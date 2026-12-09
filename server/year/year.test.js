// Tests for server/year (academic progress, credits vs XP, UNR class standing, Level-5 at-building declaration,
// two-tab deduplication & sync, forged-grant rejection, guest->account merge, account deletion, and bot distinction).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { createPresenceServer } from '../core/server.js';
import { loadConfig } from '../core/config.js';
import { createAmbientSim } from '../ambient/sim/index.js';
import { FLAG_GROUNDED, PROTOCOL_VERSION } from '../../shared/protocol.js';
import {
  BASE_COURSES, COURSES, COURSE_CREDITS, DECLARE_MIN_LEVEL, DEFAULT_CREDITS_120, DEPARTMENTS, MAX_DAILY_SESSIONS,
  QUEST_REWARDS, SERVER_XP_RULES, SESSIONS_PER_COURSE, activeCourseForDepartment, coursesForCatalog,
  formatAcademicDetail, formatCharacterSlotData, formatDeclareLockLabel, formatNearbyPlate, levelOfXp,
  renoDayKey, standingForCredits, totalXpForLevel,
} from '../../shared/academics.js';
import { loadYearCampus } from './campus.js';
import { GUEST_TTL_MS, openYearStore } from './store.js';
import { attachYear } from './index.js';

const LOOK = {
  skin: 0xd49c6e, hair: 0x1e1815, hairStyle: 'short', top: 0x003366, bottom: 0x2b394a,
  shoes: 0xebe8e0, hat: 'none', style: 'student', cls: 'warden', colorway: 0, banner: -1, body: 'm10',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(fn, timeoutMs = 5000, msg = 'condition') {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(10);
  }
  throw new Error(`timeout waiting for ${msg}`);
}

function connectClient(url, { level = 1 } = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const inbox = [];
    const waiters = new Set();
    const wakeWaiters = () => {
      for (const check of [...waiters]) check();
    };
    const client = {
      ws,
      inbox,
      id: null,
      name: null,
      lastState: null,
      acad: new Map(),
      send(obj) { ws.send(JSON.stringify(obj)); },
      sendRaw(str) { ws.send(str); },
      find(pred) { return inbox.find(pred); },
      all(pred) { return inbox.filter(pred); },
      clear() { inbox.length = 0; },
      waitFor(fn, timeoutMs = 5000, msg = 'condition') {
        const immediate = fn();
        if (immediate) return Promise.resolve(immediate);
        return new Promise((res, rej) => {
          let settled = false;
          const finish = (err, val) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            waiters.delete(check);
            if (err) rej(err);
            else res(val);
          };
          const check = () => {
            try {
              const v = fn();
              if (v) finish(null, v);
            } catch (err) {
              finish(err);
            }
          };
          const timer = setTimeout(() => finish(new Error(`timeout waiting for ${msg}`)), timeoutMs);
          timer.unref?.();
          waiters.add(check);
        });
      },
      close() { return new Promise((r) => { if (ws.readyState === 3) return r(); ws.once('close', r); ws.close(); }); },
    };
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, look: LOOK, level })));
    ws.on('message', (data, isBin) => {
      if (isBin) return;
      const m = JSON.parse(data.toString('utf8'));
      inbox.push(m);
      if (m.t === 'welcome') { client.id = m.id; client.name = m.name; resolve(client); }
      if (m.t === 'year_state') client.lastState = m;
      if (m.t === 'year_acad' && Array.isArray(m.list)) {
        for (const a of m.list) client.acad.set(a.id, a);
      }
      wakeWaiters();
    });
    ws.on('error', reject);
  });
}

async function startTestServer(yearOpts = {}) {
  let clock = 1_700_000_000_000;
  const cfg = loadConfig({ PORT: '0', HOST: '127.0.0.1', QUIET: '1' });
  const srv = await createPresenceServer(cfg, {
    chatModule: false,
    huntModule: false,
    ambientModule: false,
    simModule: false,
    now: () => clock,
  });
  const year = attachYear(srv.hub, { YEAR_ENABLED: '1', ...(yearOpts.env || {}) }, {
    force: true,
    dbFile: ':memory:',
    now: () => clock,
    classDurationMs: 200,
    classCooldownMs: 1000,
    ...yearOpts,
  });
  return {
    srv,
    hub: srv.hub,
    year,
    get clock() { return clock; },
    advance(ms) { clock += ms; },
    async stop() { year?.close(); await srv.stop(); },
  };
}

async function waitTeleportReady(hub, clientId, x, z, timeoutMs = 5000) {
  await until(() => {
    const e = hub.entity(clientId);
    return e && e.mv?.tp && Math.hypot(e.mv.tp.x - x, e.mv.tp.z - z) < 0.25;
  }, timeoutMs, `tp intent (${x.toFixed(1)}, ${z.toFixed(1)})`);
}

async function waitPos(hub, clientId, x, z, { requireTpClear = false, timeoutMs = 5000 } = {}) {
  await until(() => {
    const e = hub.entity(clientId);
    return e && e.ready && (!requireTpClear || !e.mv?.tp) && Math.hypot(e.pos.x - x, e.pos.z - z) < 0.25;
  }, timeoutMs, `server accepted pos (${x.toFixed(1)}, ${z.toFixed(1)})`);
}

// Helper: move a live client to (x, z) and walk 10 m on foot so server-accepted position & sinceTp >= 8 m are met.
async function moveAndWalk(client, hub, x, z, advance) {
  let seq = 1;
  const startX = x - 10;
  const hadPos = !!hub.entity(client.id)?.mv?.pos;
  client.send({ t: 'tp', to: [startX, z] });
  await waitTeleportReady(hub, client.id, startX, z);
  client.send({ t: 's', p: [startX, 0, z, 0, 0, FLAG_GROUNDED], seq: ++seq });
  await waitPos(hub, client.id, startX, z, { requireTpClear: hadPos });
  hub.tickOnce();
  for (let i = 1; i <= 5; i++) {
    advance(400);
    const nx = startX + i * 2;
    client.send({ t: 's', p: [nx, 0, z, 0, 3.6, FLAG_GROUNDED], seq: ++seq });
    await waitPos(hub, client.id, nx, z);
    hub.tickOnce();
  }
}

test('all 9 starter UNR departments resolve to real footprints in public/data/world.json', () => {
  const campus = loadYearCampus();
  assert.equal(DEPARTMENTS.length, 9);
  for (const d of DEPARTMENTS) {
    const entry = campus.departments.get(d.id);
    assert.ok(entry, `department ${d.id} (${d.place}) missing from world.json`);
    assert.ok(Array.isArray(entry.fp) && entry.fp.length >= 4, `department ${d.id} has footprint polygon`);
    assert.equal(campus.isAtDepartment(d.id, entry.x, entry.z, 18), true);
  }
  assert.equal(BASE_COURSES.length, 36);
  assert.equal(COURSES.length, DEFAULT_CREDITS_120 ? 56 : 36);
  for (const c of COURSES) {
    const q = Object.hasOwn(QUEST_REWARDS, c.questId) ? QUEST_REWARDS[c.questId] : null;
    assert.ok(q && q.kind === 'place', `course ${c.id} quest ${c.questId} must be a real campus place quest`);
    const p = campus.placeByName.get(q.place.toLowerCase());
    assert.ok(p, `course ${c.id} linked quest place "${q.place}" missing from world.json`);
  }
});

test('UNR class standing thresholds and pure nameplate / detail / Character slot formatters', () => {
  assert.equal(standingForCredits(0).id, 'freshman');
  assert.equal(standingForCredits(29).id, 'freshman');
  assert.equal(standingForCredits(30).id, 'sophomore');
  assert.equal(standingForCredits(59).id, 'sophomore');
  assert.equal(standingForCredits(60).id, 'junior');
  assert.equal(standingForCredits(89).id, 'junior');
  assert.equal(standingForCredits(90).id, 'senior');
  assert.equal(standingForCredits(120).id, 'senior');

  const pPlate = formatNearbyPlate({ name: 'Silver Fox 27', level: 7, academic: { dept: 'cse', standing: 'freshman', sim: false } });
  assert.equal(pPlate.text, 'Lv 7 Silver Fox 27 · CSE');

  // a simulated student's plate is identical to a real player's: same text rule, same accent rule, no badge field
  const bPlate = formatNearbyPlate({ name: 'Sage Owl 19', level: 12, academic: { dept: 'math', standing: 'sophomore', sim: true } });
  assert.equal(bPlate.text, 'Lv 12 Sage Owl 19 · Math');
  assert.equal(bPlate.kind, 'bot'); // code identifier only, never shown
  assert.equal('badge' in bPlate, false);
  assert.equal(bPlate.accent, formatNearbyPlate({ name: 'x', level: 1, academic: { dept: 'math', standing: 'sophomore', sim: false } }).accent);
  assert.equal(formatNearbyPlate({ name: 'x', level: 1, academic: { dept: null, sim: true } }).accent,
    formatNearbyPlate({ name: 'x', level: 1, academic: { dept: null, sim: false } }).accent);

  const uPlate = formatNearbyPlate({ name: 'New Wolf 10', level: 1, academic: { dept: null, standing: 'freshman', sim: false } });
  assert.equal(uPlate.text, 'Lv 1 New Wolf 10 · Undeclared');

  const sPlate = formatNearbyPlate({ name: 'Hector', level: 42, role: 'groundskeeper', kind: 'npc' });
  assert.equal(sPlate.text, 'Hector · Groundskeeper');

  const bDetail = formatAcademicDetail({ name: 'Sage Owl 19', level: 12, academic: { dept: 'math', standing: 'sophomore', sim: true } });
  assert.equal(bDetail.kindLabel, 'Student'); // a simulated student is never labelled differently on screen
  assert.equal(bDetail.kind, 'bot');
  const pDetail = formatAcademicDetail({ name: 'Silver Fox 27', level: 7, academic: { dept: 'cse', standing: 'freshman', sim: false } });
  assert.equal(bDetail.accent, formatAcademicDetail({ name: 'x', level: 1, academic: { dept: 'math', standing: 'sophomore', sim: false } }).accent);
  assert.equal(pDetail.kindLabel, 'Student');
  assert.equal(bDetail.college, 'College of Science');
  assert.equal(bDetail.department, 'Mathematics & Statistics');
  assert.equal(bDetail.standing, 'Sophomore');

  const slot = formatCharacterSlotData({ totalXp: totalXpForLevel(5), credits: 12, department: 'cse', online: true });
  assert.equal(slot.standing, 'Freshman');
  assert.equal(slot.creditsToNext, 18);
  assert.equal(slot.nextStanding, 'Sophomore');
  assert.equal(slot.canDeclare, true);
  assert.equal(slot.college, 'College of Engineering');
  assert.equal(slot.department, 'Computer Science & Engineering');
});

test('YEAR_ENABLED off (default) leaves hub untouched', async () => {
  const cfg = loadConfig({ PORT: '0', HOST: '127.0.0.1', QUIET: '1' });
  const srv = await createPresenceServer(cfg, { chatModule: false, huntModule: false, ambientModule: false, simModule: false });
  try {
    const res = attachYear(srv.hub, {});
    assert.equal(res, null);
    assert.equal(srv.hub.year, undefined);
  } finally {
    await srv.stop();
  }
});

test('everyone starts Freshman & Undeclared; forged client hello.level and lv frames (incl. unicode escape) are blocked', async () => {
  const ctx = await startTestServer();
  const c = await connectClient(ctx.srv.url, { level: 35 });
  try {
    await until(() => c.find((m) => m.t === 'year_cfg'), 5000, 'year_cfg');
    c.send({ t: 'year_hello' });
    const st = await until(() => c.lastState, 5000, 'year_state');
    assert.equal(st.level, 1);
    assert.equal(st.totalXp, 0);
    assert.equal(st.credits, 0);
    assert.equal(st.standing, 'freshman');
    assert.equal(st.department, null);
    assert.equal(typeof st.token, 'string');
    assert.equal(ctx.hub.entity(c.id).level, 1, 'hub conn.level overridden to server level 1');

    // Attempt forged client level-ups (plain and unicode-escaped)
    c.send({ t: 'lv', level: 2 });
    c.sendRaw('{"t":"\\u006cv","level":2}');
    await until(() => ctx.year.stats.blockedClientLv === 2, 5000, 'both forged lv frames blocked');
    assert.equal(ctx.hub.entity(c.id).level, 1);
    assert.equal(ctx.year.stats.blockedClientLv, 2);
  } finally {
    await c.close();
    await ctx.stop();
  }
});

test('a quest finished while a major is due is held (checked as any claim), and paid once as the major is declared', async () => {
  const bagCounts = new Map(); // conn.id -> { pebble: n }
  const takes = []; // with STORY off the server takes no finds (the hand-in is the page's)
  const ctx = await startTestServer({ getBagCount: (conn, kind) => bagCounts.get(conn.id)?.[kind] || 0, takeItems: (conn, kind, n) => { takes.push([kind, n]); return n; } });
  const c = await connectClient(ctx.srv.url);
  let c2 = null;
  try {
    c.send({ t: 'year_hello' });
    const first = await c.waitFor(() => c.lastState, 5000, 'year_state');
    const holderId = ctx.year.holderOf(c.id).holderId;
    const MAX_U = totalXpForLevel(DECLARE_MIN_LEVEL);
    ctx.year.store.grantDeed(holderId, 'q:first-building', MAX_U, 0, ctx.clock);
    await c.close();
    c2 = await connectClient(ctx.srv.url);
    c2.send({ t: 'year_hello', token: first.token });
    await c2.waitFor(() => c2.lastState?.needsDeclaration === true, 5000, 'undeclared at Lv 5');
    const has = (k) => ctx.year.store.hasDeed(holderId, k);

    // a collect claim is checked first: two finds short is refused as before, and nothing is held
    bagCounts.set(c2.id, { pebble: 2 });
    c2.clear();
    c2.send({ t: 'year_quest', id: 'collect-pebbles' });
    await c2.waitFor(() => c2.find((m) => m.t === 'year_err' && m.code === 'collect_incomplete'), 5000, 'collect_incomplete');
    assert.equal(has('p:collect-pebbles'), false);
    // with every find: held, with its id
    bagCounts.set(c2.id, { pebble: 3 });
    c2.clear();
    c2.send({ t: 'year_quest', id: 'collect-pebbles' });
    const held = await c2.waitFor(() => c2.find((m) => m.t === 'year_err' && m.code === 'must_declare_major'), 5000, 'held');
    assert.equal(held.id, 'collect-pebbles');
    assert.equal(held.held, true);
    assert.equal(has('p:collect-pebbles'), true);
    assert.equal(has('q:collect-pebbles'), false);
    // the same claim again: still held once
    ctx.advance(2500);
    c2.clear();
    c2.send({ t: 'year_quest', id: 'collect-pebbles' });
    const again = await c2.waitFor(() => c2.find((m) => m.t === 'year_err' && m.code === 'must_declare_major'), 5000, 'held again');
    assert.equal(again.id, 'collect-pebbles');
    // a place quest claimed away from its place is not held: it is kept as a walk deed, paid (or held) only once the
    // server has the player near the place after a walk (review round 6)
    const cse = ctx.year.campus.departments.get('cse');
    ctx.advance(2500);
    await moveAndWalk(c2, ctx.hub, cse.x, cse.z, (ms) => ctx.advance(ms));
    c2.clear();
    c2.send({ t: 'year_quest', id: 'nevadafit' });
    const away = await c2.waitFor(() => c2.find((m) => m.t === 'year_err' && m.code === 'must_walk_to_quest'), 5000, 'kept away');
    assert.equal(away.pending, true);
    assert.equal(has('p:nevadafit'), false);
    assert.equal(has('q:nevadafit'), false);
    // an unknown quest: must_declare_major without an id, as before
    ctx.advance(2500);
    c2.clear();
    c2.send({ t: 'year_quest', id: 'no-such-quest' });
    const unk = await c2.waitFor(() => c2.find((m) => m.t === 'year_err' && m.code === 'must_declare_major'), 5000, 'unknown while due');
    assert.equal(unk.id, undefined);
    // nothing is paid while the major is due; the held deed is not a quest in the state
    const before = ctx.year.store.stateOf(holderId);
    assert.equal(before.totalXp, MAX_U);
    assert.equal(before.questsDone.includes('collect-pebbles'), false);

    // declaring pays the held quest once (XP only for a collect), and nothing that was not held
    ctx.advance(2500);
    c2.clear();
    c2.send({ t: 'year_declare', deptId: 'english' });
    const rew = await c2.waitFor(() => c2.find((m) => m.t === 'year_reward' && m.id === 'collect-pebbles'), 5000, 'held quest paid');
    assert.equal(rew.xp, QUEST_REWARDS['collect-pebbles'].xp);
    assert.equal(rew.credits, 0);
    await c2.waitFor(() => c2.lastState.department === 'english' && c2.lastState.questsDone.includes('collect-pebbles'), 5000, 'state after declaring');
    assert.equal(c2.lastState.questsDone.includes('nevadafit'), false);
    assert.equal(c2.lastState.totalXp, MAX_U + QUEST_REWARDS['collect-pebbles'].xp);
    assert.equal(c2.all((m) => m.t === 'year_reward').length, 1);
    // a later claim of the paid quest pays nothing again
    ctx.advance(2500);
    c2.clear();
    c2.send({ t: 'year_quest', id: 'collect-pebbles' });
    await sleep(80);
    assert.equal(c2.find((m) => m.t === 'year_reward'), undefined);
    assert.equal(ctx.year.store.stateOf(holderId).totalXp, MAX_U + QUEST_REWARDS['collect-pebbles'].xp);
    assert.deepEqual(takes, [], 'STORY off: no finds taken by the server');
  } finally {
    await c2?.close();
    await ctx.stop();
  }
});

// Jump onto (x, z) (map, land-here, page load): the server sees the landing, nothing walked yet.
async function jumpOnto(c, hub, x, z, seq) {
  c.send({ t: 'tp', to: [x, z] });
  await waitTeleportReady(hub, c.id, x, z);
  c.send({ t: 's', p: [x, 0, z, 0, 0, FLAG_GROUNDED], seq });
  await waitPos(hub, c.id, x, z, { requireTpClear: true });
  hub.tickOnce();
}
// Walk 10 m on foot from (x, z) along +x, 2 m a step.
async function walkOn(c, hub, x, z, seq, advance) {
  for (let i = 1; i <= 5; i++) {
    advance(400);
    c.send({ t: 's', p: [x + i * 2, 0, z, 0, 3.6, FLAG_GROUNDED], seq: seq + i });
    await waitPos(hub, c.id, x + i * 2, z);
    hub.tickOnce();
  }
}

test('a place claim short only on the walk is kept (w:, no XP) and counted once the player walks 8 m on foot near the place', async () => {
  const ctx = await startTestServer();
  const c = await connectClient(ctx.srv.url);
  try {
    c.send({ t: 'year_hello' });
    await c.waitFor(() => c.lastState, 5000, 'year_state');
    const holderId = ctx.year.holderOf(c.id).holderId;
    const has = (k) => ctx.year.store.hasDeed(holderId, k);
    await moveAndWalk(c, ctx.hub, 0, 0, (ms) => ctx.advance(ms));
    const psac = ctx.year.campus.placeByName.get('william n pennington student achievement center');

    // jump onto the place and claim at once: refused for the walk, with the id and pending, and kept as a walk deed
    ctx.advance(2500);
    await jumpOnto(c, ctx.hub, psac.x, psac.z, 300);
    c.clear();
    c.send({ t: 'year_quest', id: 'advising' });
    const err = await c.waitFor(() => c.find((m) => m.t === 'year_err' && m.code === 'must_walk_to_quest'), 5000, 'walk refusal');
    assert.equal(err.id, 'advising');
    assert.equal(err.pending, true);
    assert.equal(has('w:advising'), true);
    assert.equal(has('q:advising'), false);
    assert.equal(c.lastState.questsDone.includes('advising'), false);

    // jumping away and walking there pays nothing: the place is far
    ctx.advance(2500);
    c.clear();
    await moveAndWalk(c, ctx.hub, 0, 0, (ms) => ctx.advance(ms));
    ctx.advance(600); ctx.hub.tickOnce(); await sleep(40);
    assert.equal(c.find((m) => m.t === 'year_reward'), undefined);
    assert.equal(has('q:advising'), false);

    // back on the place by a jump, then 10 m on foot: counted once, with its XP
    ctx.advance(2500);
    await jumpOnto(c, ctx.hub, psac.x, psac.z, 400);
    ctx.hub.tickOnce(); await sleep(40);
    assert.equal(c.find((m) => m.t === 'year_reward'), undefined, 'not paid before the walk');
    await walkOn(c, ctx.hub, psac.x, psac.z, 400, (ms) => ctx.advance(ms));
    const rew = await c.waitFor(() => c.find((m) => m.t === 'year_reward' && m.id === 'advising'), 5000, 'walk deed paid');
    assert.equal(rew.xp, QUEST_REWARDS.advising.xp);
    assert.equal(has('q:advising'), true);
    await c.waitFor(() => c.lastState.questsDone.includes('advising'), 5000, 'in the state');
    // more walking pays nothing again
    await walkOn(c, ctx.hub, psac.x + 10, psac.z, 500, (ms) => ctx.advance(ms));
    await sleep(40);
    assert.equal(c.all((m) => m.t === 'year_reward').length, 1);

    // a claim away from the place right after a jump is kept, and not paid while the player walks far from the place
    ctx.advance(2500);
    await jumpOnto(c, ctx.hub, 0, 0, 600);
    c.clear();
    c.send({ t: 'year_quest', id: 'nevadafit' });
    const far = await c.waitFor(() => c.find((m) => m.t === 'year_err' && m.code === 'must_walk_to_quest'), 5000, 'far walk refusal');
    assert.equal(far.pending, true);
    assert.equal(has('w:nevadafit'), true);
    await walkOn(c, ctx.hub, 0, 0, 600, (ms) => ctx.advance(ms));
    await sleep(40);
    assert.equal(has('q:nevadafit'), false, 'not paid far from the statue');
    assert.equal(c.find((m) => m.t === 'year_reward' && m.id === 'nevadafit'), undefined);
  } finally {
    await c.close();
    await ctx.stop();
  }
});

test('a place claim that overtakes its jump\'s landing is kept at the spot the jump lands on, and paid once walked there', async () => {
  const ctx = await startTestServer();
  const c = await connectClient(ctx.srv.url);
  try {
    c.send({ t: 'year_hello' });
    await c.waitFor(() => c.lastState, 5000, 'year_state');
    const holderId = ctx.year.holderOf(c.id).holderId;
    const has = (k) => ctx.year.store.hasDeed(holderId, k);
    await moveAndWalk(c, ctx.hub, 0, 0, (ms) => ctx.advance(ms));
    const psac = ctx.year.campus.placeByName.get('william n pennington student achievement center');

    // a jump to a far spot, its landing not in yet: a claim then is kept, and paid only near the place (below)
    ctx.advance(2500);
    c.send({ t: 'tp', to: [0, 40] });
    await waitTeleportReady(ctx.hub, c.id, 0, 40);
    c.clear();
    c.send({ t: 'year_quest', id: 'advising' });
    const far = await c.waitFor(() => c.find((m) => m.t === 'year_err' && m.code === 'must_walk_to_quest'), 5000, 'far refusal');
    assert.equal(far.pending, true);
    assert.equal(has('w:advising'), true);
    assert.equal(has('q:advising'), false);
    c.send({ t: 's', p: [0, 0, 40, 0, 0, FLAG_GROUNDED], seq: 200 });
    await waitPos(ctx.hub, c.id, 0, 40, { requireTpClear: true });
    ctx.hub.tickOnce();

    // a jump onto the place, the claim sent before the landing position: kept as a walk deed
    ctx.advance(2500);
    c.send({ t: 'tp', to: [psac.x, psac.z] });
    await waitTeleportReady(ctx.hub, c.id, psac.x, psac.z);
    c.clear();
    c.send({ t: 'year_quest', id: 'advising' });
    const err = await c.waitFor(() => c.find((m) => m.t === 'year_err' && m.code === 'must_walk_to_quest'), 5000, 'walk refusal');
    assert.equal(err.pending, true);
    assert.equal(has('w:advising'), true);
    assert.equal(has('q:advising'), false);
    // the landing comes in, then 10 m on foot: counted once, with its XP
    c.send({ t: 's', p: [psac.x, 0, psac.z, 0, 0, FLAG_GROUNDED], seq: 300 });
    await waitPos(ctx.hub, c.id, psac.x, psac.z, { requireTpClear: true });
    ctx.hub.tickOnce(); await sleep(40);
    assert.equal(c.find((m) => m.t === 'year_reward'), undefined, 'not paid before the walk');
    await walkOn(c, ctx.hub, psac.x, psac.z, 300, (ms) => ctx.advance(ms));
    const rew = await c.waitFor(() => c.find((m) => m.t === 'year_reward' && m.id === 'advising'), 5000, 'walk deed paid');
    assert.equal(rew.xp, QUEST_REWARDS.advising.xp);
    assert.equal(c.all((m) => m.t === 'year_reward').length, 1);
  } finally {
    await c.close();
    await ctx.stop();
  }
});

test('August\'s lake counts within reach of its water, as the First Year engine measures it (not only 60 m from its centre); a walk deed is paid within 25 m of a place\'s radius too', async () => {
  const ctx = await startTestServer();
  const c = await connectClient(ctx.srv.url);
  try {
    c.send({ t: 'year_hello' });
    await c.waitFor(() => c.lastState, 5000, 'year_state');
    const holderId = ctx.year.holderOf(c.id).holderId;
    const has = (k) => ctx.year.store.hasDeed(holderId, k);
    const lake = ctx.year.campus.placeByName.get('manzanita lake');
    // the reviewer's spot: on dry ground about 1 m from the shore, 82 m from the lake's centre
    assert.ok(Math.hypot(42 - lake.x, 658 - lake.z) > 80);
    // far from the water: not paid there (kept until the server has the player by the water after a walk)
    await moveAndWalk(c, ctx.hub, 42, 760, (ms) => ctx.advance(ms));
    c.clear();
    c.send({ t: 'year_quest', id: 'year-august' });
    const away = await c.waitFor(() => c.find((m) => m.t === 'year_err' && m.code === 'must_walk_to_quest'), 5000, 'far from the water');
    assert.equal(away.pending, true);
    await walkOn(c, ctx.hub, 42, 760, 900, (ms) => ctx.advance(ms));
    await sleep(40);
    assert.equal(has('q:year-august'), false);
    ctx.advance(2500);
    await moveAndWalk(c, ctx.hub, 42, 658, (ms) => ctx.advance(ms));
    const rew = await c.waitFor(() => c.find((m) => m.t === 'year_reward' && m.id === 'year-august'), 5000, 'lake paid at the shore');
    assert.equal(rew.xp, QUEST_REWARDS['year-august'].xp);
    assert.equal(has('q:year-august'), true);

    // NevadaFIT (a radius, no footprint): a claim right after a jump onto the statue is kept; the walk that ends 6 m
    // beyond its 24 m radius pays it
    const statue = ctx.year.campus.placeByName.get('john mackay');
    ctx.advance(2500);
    await jumpOnto(c, ctx.hub, statue.x, statue.z, 700);
    c.clear();
    c.send({ t: 'year_quest', id: 'nevadafit' });
    await c.waitFor(() => c.find((m) => m.t === 'year_err' && m.code === 'must_walk_to_quest'), 5000, 'walk refusal');
    assert.equal(has('w:nevadafit'), true);
    ctx.advance(2500);
    await jumpOnto(c, ctx.hub, statue.x + 20, statue.z, 800);
    await walkOn(c, ctx.hub, statue.x + 20, statue.z, 800, (ms) => ctx.advance(ms));
    await c.waitFor(() => c.find((m) => m.t === 'year_reward' && m.id === 'nevadafit'), 5000, 'walk deed paid near the radius');
    assert.equal(has('q:nevadafit'), true);
  } finally {
    await c.close();
    await ctx.stop();
  }
});

// review round 5 (Codex): frames queued together can leave the server's position short of where the page counted the
// place; such a claim near the place is kept as a walk deed and paid once the server has the player near it
test('a place claim the server does not have at the place is kept, and paid once the server has the player near it after a walk (never far from it)', async () => {
  const ctx = await startTestServer();
  const c = await connectClient(ctx.srv.url);
  try {
    c.send({ t: 'year_hello' });
    await c.waitFor(() => c.lastState, 5000, 'year_state');
    const holderId = ctx.year.holderOf(c.id).holderId;
    const has = (k) => ctx.year.store.hasDeed(holderId, k);
    const statue = ctx.year.campus.placeByName.get('john mackay');
    // 60 m out (beyond 24 + 25; review round 6: the server's position can lag 57.5 m behind the page's): kept, not paid
    // while the server has the player there
    await moveAndWalk(c, ctx.hub, statue.x + 60, statue.z, (ms) => ctx.advance(ms));
    c.clear();
    c.send({ t: 'year_quest', id: 'nevadafit' });
    const far = await c.waitFor(() => c.find((m) => m.t === 'year_err' && m.code === 'must_walk_to_quest'), 5000, 'far');
    assert.equal(far.pending, true);
    assert.equal(has('w:nevadafit'), true);
    await walkOn(c, ctx.hub, statue.x + 60, statue.z, 900, (ms) => ctx.advance(ms));
    await sleep(40);
    assert.equal(has('q:nevadafit'), false, 'not paid 60 m out');
    // the server's position catches up: once it has the player 39 m out (the reviewer's 38.9 m, within the band) after
    // the walk, the kept claim is paid, once
    ctx.advance(2500);
    c.clear();
    await moveAndWalk(c, ctx.hub, statue.x + 39, statue.z, (ms) => ctx.advance(ms));
    const rew = await c.waitFor(() => c.find((m) => m.t === 'year_reward' && m.id === 'nevadafit'), 5000, 'paid');
    assert.equal(rew.xp, QUEST_REWARDS.nevadafit.xp);
    assert.equal(has('q:nevadafit'), true);
    await walkOn(c, ctx.hub, statue.x + 39, statue.z, 900, (ms) => ctx.advance(ms));
    await sleep(40);
    assert.equal(c.all((m) => m.t === 'year_reward' && m.id === 'nevadafit').length, 1);
  } finally {
    await c.close();
    await ctx.stop();
  }
});

test('a walk deed made while a major is due is held once walked, and paid as the major is declared', async () => {
  const ctx = await startTestServer();
  const c = await connectClient(ctx.srv.url);
  let c2 = null;
  try {
    c.send({ t: 'year_hello' });
    const first = await c.waitFor(() => c.lastState, 5000, 'year_state');
    const holderId = ctx.year.holderOf(c.id).holderId;
    const MAX_U = totalXpForLevel(DECLARE_MIN_LEVEL);
    ctx.year.store.grantDeed(holderId, 'q:first-building', MAX_U, 0, ctx.clock);
    await c.close();
    c2 = await connectClient(ctx.srv.url);
    c2.send({ t: 'year_hello', token: first.token });
    await c2.waitFor(() => c2.lastState?.needsDeclaration === true, 5000, 'undeclared at Lv 5');
    const has = (k) => ctx.year.store.hasDeed(holderId, k);
    await moveAndWalk(c2, ctx.hub, 0, 0, (ms) => ctx.advance(ms));
    const psac = ctx.year.campus.placeByName.get('william n pennington student achievement center');
    ctx.advance(2500);
    await jumpOnto(c2, ctx.hub, psac.x, psac.z, 300);
    c2.clear();
    c2.send({ t: 'year_quest', id: 'advising' });
    await c2.waitFor(() => c2.find((m) => m.t === 'year_err' && m.code === 'must_walk_to_quest' && m.pending), 5000, 'kept');
    await walkOn(c2, ctx.hub, psac.x, psac.z, 300, (ms) => ctx.advance(ms));
    await until(() => has('p:advising'), 5000, 'held after the walk');
    assert.equal(has('q:advising'), false);
    assert.equal(c2.find((m) => m.t === 'year_reward'), undefined);
    ctx.advance(2500);
    c2.clear();
    c2.send({ t: 'year_declare', deptId: 'english' });
    const rew = await c2.waitFor(() => c2.find((m) => m.t === 'year_reward' && m.id === 'advising'), 5000, 'paid on declare');
    assert.equal(rew.xp, QUEST_REWARDS.advising.xp);
    assert.equal(has('q:advising'), true);
    await walkOn(c2, ctx.hub, psac.x + 10, psac.z, 400, (ms) => ctx.advance(ms));
    await sleep(40);
    assert.equal(c2.all((m) => m.t === 'year_reward' && m.id === 'advising').length, 1);
  } finally {
    await c2?.close();
    await ctx.stop();
  }
});

// rebased onto release 69 (ECON, STATS): a quest paid after its claim (a walk or a held deed) takes onYearQuest's own
// grant: with ECON's hooks installed a place quest commits with its course completions in one transaction, STATS hears
// a quest deed, and a grant ECON rolls back leaves the deed kept for the next try
test('with ECON installed, a walk deed and a held quest are paid through the one-transaction grant; one rolled back stays kept, and is paid next time', async () => {
  const ctx = await startTestServer();
  const c = await connectClient(ctx.srv.url);
  let c2 = null;
  try {
    ctx.year.econHooks({ canStart: () => ({ ok: true }) });
    const deedEvents = [];
    ctx.year.onEvent((ev) => { if (ev === 'quest_deed') deedEvents.push(ev); });
    const store = ctx.year.store;
    const grant = store.grantDeed.bind(store);
    const calls = [];
    let failNext = false;
    store.grantDeed = (h, key, xp, cr, at, opts) => {
      calls.push({ key, opts });
      if (failNext && key.startsWith('q:')) { failNext = false; throw new Error('econ hook refused'); }
      return grant(h, key, xp, cr, at, opts);
    };
    c.send({ t: 'year_hello' });
    const first = await c.waitFor(() => c.lastState, 5000, 'year_state');
    const holderId = ctx.year.holderOf(c.id).holderId;
    const has = (k) => store.hasDeed(holderId, k);
    await moveAndWalk(c, ctx.hub, 0, 0, (ms) => ctx.advance(ms));
    const psac = ctx.year.campus.placeByName.get('william n pennington student achievement center');
    ctx.advance(2500);
    await jumpOnto(c, ctx.hub, psac.x, psac.z, 300);
    c.send({ t: 'year_quest', id: 'advising' });
    await c.waitFor(() => c.find((m) => m.t === 'year_err' && m.code === 'must_walk_to_quest' && m.pending), 5000, 'kept');
    assert.equal(has('w:advising'), true);
    failNext = true; // ECON rolls the first payment back
    await walkOn(c, ctx.hub, psac.x, psac.z, 300, (ms) => ctx.advance(ms));
    await until(() => calls.some((x) => x.key === 'q:advising'), 5000, 'payment tried');
    assert.equal(has('q:advising'), false, 'rolled back: not paid');
    assert.equal(deedEvents.length, 0);
    await walkOn(c, ctx.hub, psac.x + 10, psac.z, 400, (ms) => ctx.advance(ms));
    const rew = await c.waitFor(() => c.find((m) => m.t === 'year_reward' && m.id === 'advising'), 5000, 'paid on the next walk');
    assert.equal(rew.xp, QUEST_REWARDS.advising.xp);
    assert.equal(has('q:advising'), true);
    assert.deepEqual(calls.filter((x) => x.key === 'q:advising').map((x) => x.opts), [{ completeCourses: true }, { completeCourses: true }]);
    assert.equal(deedEvents.length, 1, 'STATS hears one quest deed');

    // a held quest paid on declaring takes the same grant
    const MAX_U = totalXpForLevel(DECLARE_MIN_LEVEL);
    grant(holderId, 'q:first-building', MAX_U, 0, ctx.clock);
    await c.close();
    c2 = await connectClient(ctx.srv.url);
    c2.send({ t: 'year_hello', token: first.token });
    await c2.waitFor(() => c2.lastState?.needsDeclaration === true, 5000, 'undeclared at Lv 5');
    await moveAndWalk(c2, ctx.hub, 0, 0, (ms) => ctx.advance(ms));
    const mines = ctx.year.campus.placeByName.get(QUEST_REWARDS.keck.place.toLowerCase());
    ctx.advance(2500);
    await jumpOnto(c2, ctx.hub, mines.x, mines.z, 500);
    await walkOn(c2, ctx.hub, mines.x, mines.z, 500, (ms) => ctx.advance(ms));
    c2.send({ t: 'year_quest', id: 'keck' });
    await until(() => has('p:keck'), 5000, 'held');
    ctx.advance(2500);
    c2.clear();
    c2.send({ t: 'year_declare', deptId: 'english' });
    await c2.waitFor(() => c2.find((m) => m.t === 'year_reward' && m.id === 'keck'), 5000, 'paid on declare');
    assert.deepEqual(calls.filter((x) => x.key === 'q:keck').map((x) => x.opts), [{ completeCourses: true }]);
    assert.equal(deedEvents.length, 2);
  } finally {
    await c2?.close();
    await c.close().catch(() => {});
    await ctx.stop();
  }
});

// review round 7 (Codex): one walk pays two walk deeds; the first reaches Lv 5 while undeclared, so the second is held
// for the major (p:), not recorded paid for 0 XP
test('two walk deeds paid by one walk: the one paid after Lv 5 is reached is held for the major, and paid in full on declaring', async () => {
  const ctx = await startTestServer();
  const c = await connectClient(ctx.srv.url);
  let c2 = null;
  try {
    c.send({ t: 'year_hello' });
    const first = await c.waitFor(() => c.lastState, 5000, 'year_state');
    const holderId = ctx.year.holderOf(c.id).holderId;
    const MAX_U = totalXpForLevel(DECLARE_MIN_LEVEL);
    ctx.year.store.grantDeed(holderId, 'q:first-building', MAX_U - QUEST_REWARDS.keck.xp, 0, ctx.clock);
    ctx.year.store.grantDeed(holderId, 'w:keck', 0, 0, ctx.clock);
    ctx.year.store.grantDeed(holderId, 'w:nevadafit', 0, 0, ctx.clock);
    await c.close();
    c2 = await connectClient(ctx.srv.url);
    c2.send({ t: 'year_hello', token: first.token });
    await c2.waitFor(() => c2.lastState && c2.lastState.needsDeclaration === false, 5000, 'below Lv 5');
    const has = (k) => ctx.year.store.hasDeed(holderId, k);
    // between the statue and Mackay Mines: both places are within the walk-deed band
    const a = ctx.year.campus.placeByName.get('john mackay');
    const b = ctx.year.campus.placeByName.get('mackay mines');
    await moveAndWalk(c2, ctx.hub, (a.x + b.x) / 2, (a.z + b.z) / 2, (ms) => ctx.advance(ms));
    await until(() => (has('q:keck') || has('p:keck')) && (has('q:nevadafit') || has('p:nevadafit')), 5000, 'both walk deeds handled');
    const paidFirst = has('q:keck') ? 'keck' : 'nevadafit';
    const heldId = paidFirst === 'keck' ? 'nevadafit' : 'keck';
    assert.equal(has('q:' + paidFirst), true);
    assert.equal(has('p:' + heldId), true, 'the second is held for the major');
    assert.equal(has('q:' + heldId), false, 'and not recorded paid');
    await c2.waitFor(() => c2.lastState?.needsDeclaration === true, 5000, 'Lv 5, undeclared');
    const before = ctx.year.store.stateOf(holderId).totalXp;
    ctx.advance(2500);
    c2.clear();
    c2.send({ t: 'year_declare', deptId: 'english' });
    const rew = await c2.waitFor(() => c2.find((m) => m.t === 'year_reward' && m.id === heldId), 5000, 'held deed paid on declaring');
    assert.equal(rew.xp, QUEST_REWARDS[heldId].xp);
    assert.equal(ctx.year.store.stateOf(holderId).totalXp, before + QUEST_REWARDS[heldId].xp);
  } finally {
    await c2?.close();
    await ctx.stop();
  }
});

test('XP vs credits & real-day course pacing: single session gives XP only (0 cr); 4 distinct Reno days + linked quest completes course ONCE (+3 cr); daily caps & Freshman->Senior verified', async () => {
  const bagCounts = new Map(); // conn.id -> { pebble: n }
  const ctx = await startTestServer({
    getBagCount: (conn, kind) => bagCounts.get(conn.id)?.[kind] || 0,
    classDurationMs: 150,
    classCooldownMs: 500,
  });
  const c = await connectClient(ctx.srv.url);
  try {
    c.send({ t: 'year_hello' });
    const initState = await c.waitFor(() => c.lastState, 5000, 'year_state');
    const guestToken = initState.token;

    // 1. Collecting quest refused until server hunt bag actually has 3 pebbles
    c.clear();
    c.send({ t: 'year_quest', id: 'collect-pebbles' });
    const err = await c.waitFor(() => c.find((m) => m.t === 'year_err' && m.code === 'collect_incomplete'), 5000, 'collect_incomplete');
    assert.equal(err.need, 3);

    // Once server bag has 3 pebbles, collect-pebbles gives XP ONLY, ZERO credits!
    bagCounts.set(c.id, { pebble: 3 });
    c.clear();
    c.send({ t: 'year_quest', id: 'collect-pebbles' });
    const rew = await c.waitFor(
      () => c.lastState?.questsDone?.includes('collect-pebbles') && c.find((m) => m.t === 'year_reward' && m.id === 'collect-pebbles'),
      5000,
      'collect reward',
    );
    assert.equal(rew.xp, QUEST_REWARDS['collect-pebbles'].xp);
    assert.equal(rew.credits, 0, 'collecting quest MUST NEVER grant academic credits');
    assert.equal(c.lastState.credits, 0);
    assert.equal(c.lastState.standing, 'freshman');

    // 2. Real 1-credit UNR orientation quest NevadaFIT at John Mackay statue gives XP + 1 real credit (once)
    const statue = ctx.year.campus.placeByName.get('john mackay');
    await moveAndWalk(c, ctx.hub, statue.x, statue.z, (ms) => ctx.advance(ms));
    c.clear();
    c.send({ t: 'year_quest', id: 'nevadafit' });
    const fit = await c.waitFor(
      () => c.lastState?.credits === 1 && c.find((m) => m.t === 'year_reward' && m.id === 'nevadafit'),
      5000,
      'nevadafit reward',
    );
    assert.equal(fit.credits, 1);
    assert.equal(c.lastState.credits, 1);

    // 3. Course session at CSE building: away from building -> rejected
    c.clear();
    c.send({ t: 'year_class_start', deptId: 'cse' });
    await c.waitFor(() => c.find((m) => m.t === 'year_err' && m.code === 'not_at_building'), 5000, 'not_at_building');

    // Walk to CSE building -> Session 1/4 -> +25 XP ONLY, 0 credits!
    const cse = ctx.year.campus.departments.get('cse');
    const math = ctx.year.campus.departments.get('math');
    const eng = ctx.year.campus.departments.get('english');
    await moveAndWalk(c, ctx.hub, cse.x, cse.z, (ms) => ctx.advance(ms));
    c.clear();
    c.send({ t: 'year_class_start', deptId: 'cse' });
    await c.waitFor(() => c.find((m) => m.t === 'year_class' && m.state === 'started'), 5000, 'session 1 started');

    // Immediate second start during active session is rejected
    c.send({ t: 'year_class_start', deptId: 'cse' });
    await c.waitFor(() => c.find((m) => m.t === 'year_err' && m.code === 'class_in_progress'), 5000, 'class_in_progress');

    ctx.advance(200);
    ctx.hub.tickOnce();
    const done1 = await c.waitFor(
      () => c.lastState?.todaySessions === 1 && c.find((m) => m.t === 'year_class' && m.state === 'completed'),
      5000,
      'session 1 completed',
    );
    assert.equal(done1.credits, 0, 'a single session MUST grant 0 credits');
    assert.equal(done1.xp, SERVER_XP_RULES.sessionXp);
    assert.equal(done1.sessionsDone, 1);
    assert.equal(done1.sessionsRequired, SESSIONS_PER_COURSE);
    assert.equal(c.lastState.credits, 1, 'still only 1 credit from NevadaFIT — no 1-click class credits');
    assert.equal(c.lastState.todaySessions, 1);

    // Pressing Attend again at CSE on the SAME Reno day -> rejected with course_done_today (cannot spam Senior in 30m!)
    ctx.advance(600);
    c.clear();
    c.send({ t: 'year_class_start', deptId: 'cse' });
    await c.waitFor(() => c.find((m) => m.t === 'year_err' && m.code === 'course_done_today'), 5000, 'course_done_today');

    // Attend 2nd session of the SAME Reno day at a different department (Math) -> succeeds, hitting MAX_DAILY_SESSIONS (2/2)
    ctx.advance(2500);
    await moveAndWalk(c, ctx.hub, math.x, math.z, (ms) => ctx.advance(ms));
    c.clear();
    c.send({ t: 'year_class_start', deptId: 'math' });
    await c.waitFor(() => c.find((m) => m.t === 'year_class' && m.state === 'started'), 5000, 'math session started');
    ctx.advance(200);
    ctx.hub.tickOnce();
    await c.waitFor(
      () => c.lastState?.todaySessions === MAX_DAILY_SESSIONS && c.find((m) => m.t === 'year_class' && m.state === 'completed'),
      5000,
      'math session completed',
    );
    assert.equal(c.lastState.todaySessions, MAX_DAILY_SESSIONS);
    assert.equal(c.lastState.credits, 1, '2 sessions on Day 1 still yield 0 class credits');

    // Trying a 3rd session on the SAME Reno day at English -> rejected with daily_session_limit!
    ctx.advance(2500);
    await moveAndWalk(c, ctx.hub, eng.x, eng.z, (ms) => ctx.advance(ms));
    c.clear();
    c.send({ t: 'year_class_start', deptId: 'english' });
    await c.waitFor(() => c.find((m) => m.t === 'year_err' && m.code === 'daily_session_limit'), 5000, 'daily_session_limit');

    // Leaving building mid-session cancels it with 0 XP / 0 sessions recorded
    ctx.advance(86_400_000); // next Reno day (Day 2)
    ctx.hub.tickOnce();
    await c.waitFor(() => c.lastState.todaySessions === 0, 5000, 'day rollover resets todaySessions');
    await moveAndWalk(c, ctx.hub, cse.x, cse.z, (ms) => ctx.advance(ms));
    // Clear teleport cooldown BEFORE starting the class so the fake clock stays strictly below endsAt while leaving.
    ctx.advance(2500);
    c.clear();
    c.send({ t: 'year_class_start', deptId: 'cse' });
    await c.waitFor(() => c.find((m) => m.t === 'year_class' && m.state === 'started'), 5000, 'session 2 started');
    c.send({ t: 'tp', to: [statue.x, statue.z] });
    await waitTeleportReady(ctx.hub, c.id, statue.x, statue.z);
    c.send({ t: 's', p: [statue.x, 0, statue.z, 0, 0, FLAG_GROUNDED], seq: 99 });
    await waitPos(ctx.hub, c.id, statue.x, statue.z, { requireTpClear: true });
    ctx.hub.tickOnce();
    await c.waitFor(
      () => c.lastState?.activeClass === null && c.find((m) => m.t === 'year_class' && m.state === 'cancelled'),
      5000,
      'session cancelled on leave',
    );
    assert.equal(c.lastState.courseSessions['cse-1']?.count, 1, 'cancelled session not counted');

    // Finish CSE-1 sessions 2, 3, and 4 across Reno Days 2, 3, and 4 (WITHOUT doing linked quest 'advising' yet!)
    ctx.advance(2500);
    await moveAndWalk(c, ctx.hub, cse.x, cse.z, (ms) => ctx.advance(ms));
    for (let day = 2; day <= 4; day++) {
      if (day > 2) {
        ctx.advance(86_400_000);
        ctx.hub.tickOnce();
      }
      if (c.lastState.needsDeclaration) {
        // Level 5 reached while Undeclared: XP stops at exactly Lv 5 and classes wait until a major is declared.
        assert.equal(c.lastState.level, DECLARE_MIN_LEVEL);
        assert.equal(c.lastState.totalXp, totalXpForLevel(DECLARE_MIN_LEVEL), 'undeclared XP capped at exact Lv 5');
        c.clear();
        c.send({ t: 'year_class_start', deptId: 'cse' });
        await until(() => c.find((m) => m.t === 'year_err' && m.code === 'must_declare_major'), 5000, 'must_declare_major');
        c.send({ t: 'year_declare', deptId: 'cse' });
        await until(() => c.lastState.department === 'cse' && c.lastState.needsDeclaration === false, 5000, 'declared cse');
      }
      c.clear();
      c.send({ t: 'year_class_start', deptId: 'cse' });
      await c.waitFor(() => c.find((m) => m.t === 'year_class' && m.state === 'started'), 5000, `cse day ${day} start`);
      ctx.advance(200);
      ctx.hub.tickOnce();
      await c.waitFor(
        () => c.lastState?.courseSessions?.['cse-1']?.count === day && c.find((m) => m.t === 'year_class' && m.state === 'completed'),
        5000,
        `cse day ${day} done`,
      );
    }
    // 4/4 sessions done, but linked quest 'advising' not done yet -> still 0 course credits, and extra session returns needs_course_quest!
    assert.equal(c.lastState.courseSessions['cse-1']?.count, 4);
    assert.equal(c.lastState.credits, 1, 'course credits withheld until linked quest is ALSO completed');
    assert.equal(c.lastState.coursesCompleted.includes('cse-1'), false);
    ctx.advance(86_400_000);
    ctx.hub.tickOnce();
    c.clear();
    c.send({ t: 'year_class_start', deptId: 'cse' });
    await c.waitFor(() => c.find((m) => m.t === 'year_err' && m.code === 'needs_course_quest'), 5000, 'needs_course_quest');

    // Now walk to Advising Center and complete 'advising' -> IMMEDIATELY completes cse-1 for +3 credits +60 XP ONCE!
    const psac = ctx.year.campus.placeByName.get('william n pennington student achievement center');
    await moveAndWalk(c, ctx.hub, psac.x, psac.z, (ms) => ctx.advance(ms));
    c.clear();
    c.send({ t: 'year_quest', id: 'advising' });
    const cc = await c.waitFor(
      () => c.lastState?.coursesCompleted?.includes('cse-1') && c.find((m) => m.t === 'year_course' && m.courseId === 'cse-1'),
      5000,
      'cse-1 course completed',
    );
    assert.equal(cc.credits, COURSE_CREDITS);
    assert.equal(cc.xp, SERVER_XP_RULES.courseXp);
    assert.equal(c.lastState.credits, 4, '1 (NevadaFIT) + 3 (cse-1 completed)');
    assert.ok(c.lastState.coursesCompleted.includes('cse-1'));

    // Verify course is NEVER repeatable + Freshman -> Sophomore (30) -> Junior (60) -> Senior (90) over realistic multi-week days
    const holderId = ctx.year.store.guest(
      (await import('node:crypto')).createHash('sha256').update(guestToken).digest('hex')
    ).id;
    const dup = ctx.year.store.recordCourseSession(holderId, 'cse-1', 0, ctx.clock + 86_400_000);
    assert.equal(dup.ok, false);
    assert.equal(dup.code, 'course_already_completed', 'completed course can NEVER be repeated');

    // Complete all fieldwork quests + 29 more distinct courses (30 total courses = 90 cr + 1 cr NevadaFIT = 91 cr) across real days
    let simT = ctx.clock + 2 * 86_400_000;
    for (const q of Object.values(QUEST_REWARDS)) {
      if (q.kind === 'place' && q.credits === 0) ctx.year.store.grantDeed(holderId, 'q:' + q.id, q.xp, 0, simT);
    }
    const remainingCourses = coursesForCatalog({ credits120: ctx.year.credits120On }).filter((course) => course.id !== 'cse-1').slice(0, 29);
    let completedTotal = 1;
    let dayOffset = 0;
    for (const course of remainingCourses) {
      // Finish 1 course over 4 distinct Reno days (accounting for existing 1 math-1 session already recorded on day 1)
      const have = ctx.year.store.stateOf(holderId).courseSessions[course.id]?.count || 0;
      for (let s = have; s < SESSIONS_PER_COURSE; s++) {
        dayOffset++;
        const r = ctx.year.store.recordCourseSession(holderId, course.id, 0, simT + dayOffset * 86_400_000);
        assert.equal(r.ok, true, `session ${s + 1} for ${course.id}`);
      }
      completedTotal++;
      const stNow = ctx.year.store.stateOf(holderId);
      if (completedTotal === 10) assert.equal(stNow.standing, 'sophomore', '10 courses (31 cr) -> Sophomore');
      if (completedTotal === 20) assert.equal(stNow.standing, 'junior', '20 courses (61 cr) -> Junior');
      if (completedTotal === 30) assert.equal(stNow.standing, 'senior', '30 courses (91 cr) -> Senior');
    }
    assert.equal(ctx.year.store.stateOf(holderId).credits, 91);
    assert.equal(ctx.year.store.stateOf(holderId).standing, 'senior');
    assert.equal(ctx.year.store.stateOf(holderId).coursesCompleted.length, 30);
  } finally {
    await c.close();
    await ctx.stop();
  }
});

test('mandatory Level-5 declaration: blocked below Lv 5, XP capped at exact Lv 5 while Undeclared, study actions refused, first declare from anywhere (even on a broom), persists across reload, syncs to a sibling tab; switching later needs the building and NEVER wipes progress', async () => {
  const ctx = await startTestServer({ classDurationMs: 0, classCooldownMs: 0 });
  const c = await connectClient(ctx.srv.url);
  let c2 = null;
  let c3 = null;
  try {
    c.send({ t: 'year_hello' });
    const first = await until(() => c.lastState, 5000, 'year_state');
    const token = first.token;
    assert.equal(first.needsDeclaration, false, 'Lv 1 never needs to declare');
    assert.equal(first.canStudy, true, 'STUDENT_GATE off: everyone can study');
    const cse = ctx.year.campus.departments.get('cse');
    const eng = ctx.year.campus.departments.get('english');
    const MAX_U = totalXpForLevel(DECLARE_MIN_LEVEL);

    // Walk to CSE building at Level 1 -> refused (level_required)
    await moveAndWalk(c, ctx.hub, cse.x, cse.z, (ms) => ctx.advance(ms));
    c.clear();
    c.send({ t: 'year_declare', deptId: 'cse' });
    const lvErr = await until(() => c.find((m) => m.t === 'year_err' && m.code === 'level_required'), 5000, 'level_required');
    assert.equal(lvErr.need, DECLARE_MIN_LEVEL);

    // Earn XP legitimately via campus quests until Level 5 is reached
    const quests = ['first-building', 'advising', 'library', 'the-joe', 'workout', 'nevadafit', 'arboretum'];
    let blockedQuest = null;
    for (const qid of quests) {
      const q = QUEST_REWARDS[qid];
      const pl = ctx.year.campus.placeByName.get(q.place.toLowerCase());
      ctx.advance(2500);
      await moveAndWalk(c, ctx.hub, pl.x, pl.z, (ms) => ctx.advance(ms));
      if (c.lastState.needsDeclaration) { blockedQuest = qid; break; }
      c.send({ t: 'year_quest', id: qid });
      await until(() => c.lastState.questsDone.includes(qid), 5000, `quest ${qid}`);
      if (c.lastState.needsDeclaration) {
        blockedQuest = quests[quests.indexOf(qid) + 1];
        const nq = QUEST_REWARDS[blockedQuest];
        const np = ctx.year.campus.placeByName.get(nq.place.toLowerCase());
        ctx.advance(2500);
        await moveAndWalk(c, ctx.hub, np.x, np.z, (ms) => ctx.advance(ms));
        break;
      }
    }
    assert.ok(blockedQuest, 'quests reach Level 5');
    assert.equal(c.lastState.level, DECLARE_MIN_LEVEL);
    assert.equal(c.lastState.totalXp, MAX_U, 'the crossing grant lands at exact Lv 5 with 0 overflow XP');
    assert.equal(c.lastState.xp, 0);
    assert.equal(c.lastState.department, null);
    assert.equal(c.lastState.needsDeclaration, true);

    // Quest, class and talk are refused with must_declare_major; walking keeps metres but adds no XP
    c.clear();
    c.send({ t: 'year_quest', id: blockedQuest });
    const qErr = await until(() => c.find((m) => m.t === 'year_err' && m.code === 'must_declare_major'), 5000, 'quest must_declare_major');
    assert.equal(qErr.need, DECLARE_MIN_LEVEL);
    assert.equal(qErr.level, DECLARE_MIN_LEVEL);
    assert.equal(qErr.id, blockedQuest, 'a quest claim checked at its place is held for the declaration');
    assert.equal(qErr.held, true);
    assert.equal(c.lastState.questsDone.includes(blockedQuest), false);
    ctx.advance(2500);
    await moveAndWalk(c, ctx.hub, cse.x, cse.z, (ms) => ctx.advance(ms));
    c.clear();
    c.send({ t: 'year_class_start', deptId: 'cse' });
    await until(() => c.find((m) => m.t === 'year_err' && m.code === 'must_declare_major'), 5000, 'class must_declare_major');
    c.clear();
    c.send({ t: 'year_talk', npcId: 'lake-groundskeeper' });
    await until(() => c.find((m) => m.t === 'year_err' && m.code === 'must_declare_major'), 5000, 'talk must_declare_major');
    ctx.advance(61_000);
    ctx.hub.tickOnce();
    await sleep(40);
    const holderId = ctx.year.holderOf(c.id).holderId;
    assert.equal(ctx.year.store.stateOf(holderId).totalXp, MAX_U, 'active minutes and walking add no XP while Undeclared');
    assert.equal(ctx.year.store.stateOf(holderId).classesCount, 0, 'no class session was recorded');

    // Reload before declaring: the server still says needsDeclaration on the next hello
    await c.close();
    c2 = await connectClient(ctx.srv.url);
    c2.send({ t: 'year_hello', token });
    const reloaded = await until(() => c2.lastState, 5000, 'reloaded state');
    assert.equal(reloaded.needsDeclaration, true, 'reload cannot skip the Declare window');
    assert.equal(reloaded.totalXp, MAX_U);

    // A sibling tab on the same holder
    c3 = await connectClient(ctx.srv.url);
    c3.send({ t: 'year_hello', token });
    await until(() => c3.lastState?.needsDeclaration === true, 5000, 'sibling tab needs declaration');

    // First declaration works from anywhere, even mid-air on a broom far from the building
    await moveAndWalk(c2, ctx.hub, cse.x, cse.z, (ms) => ctx.advance(ms));
    const conn2 = ctx.hub.conns.get(c2.id);
    conn2.meta.broom = true;
    c2.clear(); c3.clear();
    c2.send({ t: 'year_declare', deptId: 'english' });
    const dec1 = await until(() => c2.find((m) => m.t === 'year_declared' && m.deptId === 'english'), 5000, 'declared english from CSE on a broom');
    assert.equal(dec1.prev, null);
    conn2.meta.broom = false;
    await until(() => c2.lastState.department === 'english' && c2.lastState.needsDeclaration === false, 5000, 'gate cleared');
    await until(() => c3.find((m) => m.t === 'year_declared' && m.deptId === 'english'), 5000, 'sibling tab got year_declared');
    await until(() => c3.lastState.needsDeclaration === false && c3.lastState.department === 'english', 5000, 'sibling tab gate cleared');
    // XP unlocked: the quest held while Undeclared pays in full beyond Lv 5 as the major is declared (the client
    // finished it for good when it sent the claim), once
    const bq = QUEST_REWARDS[blockedQuest];
    const heldReward = await until(() => c2.find((m) => m.t === 'year_reward' && m.id === blockedQuest), 5000, 'held quest paid on declaring');
    assert.equal(heldReward.xp, bq.xp);
    await until(() => c2.lastState.questsDone.includes(blockedQuest), 5000, 'held quest in questsDone');
    assert.equal(c2.lastState.totalXp, MAX_U + bq.xp, 'declaring pays the held quest and nothing else');
    const bp = ctx.year.campus.placeByName.get(bq.place.toLowerCase());
    ctx.advance(2500);
    await moveAndWalk(c2, ctx.hub, bp.x, bp.z, (ms) => ctx.advance(ms));
    c2.clear();
    c2.send({ t: 'year_quest', id: blockedQuest });
    await sleep(80);
    assert.equal(c2.find((m) => m.t === 'year_reward'), undefined, 'a claim after the held pay pays nothing again');
    assert.equal(c2.lastState.totalXp, MAX_U + bq.xp, 'XP climbs past Lv 5 once declared, once');

    const beforeSwitch = {
      level: c2.lastState.level,
      totalXp: c2.lastState.totalXp,
      credits: c2.lastState.credits,
      classesCount: c2.lastState.classesCount,
      standing: c2.lastState.standing,
      questsDone: c2.lastState.questsDone.length,
    };

    // Switching majors later still requires standing at the new department's building, on foot
    ctx.advance(3000);
    await moveAndWalk(c2, ctx.hub, eng.x, eng.z, (ms) => ctx.advance(ms));
    c2.clear();
    c2.send({ t: 'year_declare', deptId: 'cse' });
    await until(() => c2.find((m) => m.t === 'year_err' && m.code === 'not_at_building'), 5000, 'switch not_at_building');
    ctx.advance(3000);
    await moveAndWalk(c2, ctx.hub, cse.x, cse.z, (ms) => ctx.advance(ms));
    conn2.meta.broom = true;
    c2.clear();
    c2.send({ t: 'year_declare', deptId: 'cse' });
    await until(() => c2.find((m) => m.t === 'year_err' && m.code === 'must_be_on_foot'), 5000, 'switch must_be_on_foot');
    conn2.meta.broom = false;
    c2.clear();
    c2.send({ t: 'year_declare', deptId: 'cse' });
    const dec2 = await until(() => c2.find((m) => m.t === 'year_declared' && m.deptId === 'cse'), 5000, 'switched to cse');
    assert.equal(dec2.prev, 'english');
    assert.equal(c2.lastState.department, 'cse');
    assert.ok(c2.lastState.totalXp >= beforeSwitch.totalXp, 'XP preserved on department change');
    assert.ok(c2.lastState.level >= beforeSwitch.level, 'level preserved on department change');
    assert.equal(c2.lastState.credits, beforeSwitch.credits, 'credits preserved on department change');
    assert.equal(c2.lastState.classesCount, beforeSwitch.classesCount, 'attended sessions preserved');
    assert.equal(c2.lastState.standing, beforeSwitch.standing, 'standing preserved');
    assert.equal(c2.lastState.questsDone.length, beforeSwitch.questsDone, 'quests preserved');

    // Reconnect with same token -> progress & department persist on server
    await c2.close();
    const c4 = await connectClient(ctx.srv.url);
    try {
      c4.send({ t: 'year_hello', token });
      const st4 = await until(() => c4.lastState, 5000, 'reconnected state');
      assert.equal(st4.department, 'cse');
      assert.equal(st4.needsDeclaration, false);
      assert.equal(st4.credits, beforeSwitch.credits);
      assert.ok(st4.totalXp >= beforeSwitch.totalXp);
    } finally {
      await c4.close();
    }
  } finally {
    await c.close();
    if (c2) await c2.close();
    if (c3) await c3.close();
    await ctx.stop();
  }
});

test('undeclared XP cap (store): Lv 4 crossing lands at exact Lv 5, legacy holders above Lv 5 keep every point but earn 0 more, all grant paths capped, declaring unlocks XP', () => {
  let clock = 1_700_000_000_000;
  const store = openYearStore({ file: ':memory:', now: () => clock });
  try {
    const MAX_U = totalXpForLevel(DECLARE_MIN_LEVEL);
    assert.equal(MAX_U, 360);
    const setXp = (id, xp) => store.db.prepare('UPDATE holders SET total_xp = ? WHERE id = ?').run(xp, id);

    // Lv 4 player crossing 360 lands at exact Lv 5 with 0 overflow
    const a = store.createGuest('tok-cap-a');
    setXp(a.id, 350);
    assert.equal(store.stateOf(a.id).level, 4);
    assert.equal(store.stateOf(a.id).needsDeclaration, false);
    const g1 = store.grantDeed(a.id, 'q:library', 40, 0, clock);
    assert.equal(g1.granted, true);
    assert.equal(g1.xp, 10, 'only the XP up to exact Lv 5 is paid');
    assert.equal(g1.state.totalXp, MAX_U);
    assert.equal(g1.state.level, DECLARE_MIN_LEVEL);
    assert.equal(g1.state.xp, 0);
    assert.equal(g1.state.needsDeclaration, true);
    // Further grants: deed recorded (never re-payable) but 0 XP; credits still count
    const g2 = store.grantDeed(a.id, 'q:nevadafit', 80, 1, clock);
    assert.equal(g2.granted, true);
    assert.equal(g2.xp, 0);
    assert.equal(g2.state.totalXp, MAX_U);
    assert.equal(g2.state.credits, 1, 'credits are not capped');
    const f = store.addFlow(a.id, { xp: 5, metres: 40, minutes: 1, at: clock });
    assert.equal(f.xp, 0);
    assert.equal(f.state.totalXp, MAX_U);
    assert.equal(f.state.metres, 40, 'metres still recorded');
    assert.equal(f.state.minutes, 1);
    // Course session + completion capped too
    store.grantDeed(a.id, 'q:advising', 40, 0, clock);
    for (let d = 0; d < SESSIONS_PER_COURSE; d++) {
      const r = store.recordCourseSession(a.id, 'cse-1', 0, clock + d * 86_400_000);
      assert.equal(r.ok, true);
      assert.equal(r.sessionXp, 0);
      if (d === SESSIONS_PER_COURSE - 1) {
        assert.equal(r.completedCourses.length, 1);
        assert.equal(r.completedCourses[0].xp, 0, 'completion XP capped');
        assert.equal(r.completedCourses[0].credits, COURSE_CREDITS, 'completion credits still granted');
      }
    }
    assert.equal(store.stateOf(a.id).totalXp, MAX_U);
    assert.equal(store.stateOf(a.id).credits, 1 + COURSE_CREDITS);

    // Declaring unlocks XP from the next grant on
    const dec = store.declareDepartment(a.id, 'cse', DECLARE_MIN_LEVEL, clock);
    assert.equal(dec.ok, true);
    assert.equal(dec.state.needsDeclaration, false);
    assert.equal(dec.state.totalXp, MAX_U);
    const g3 = store.grantDeed(a.id, 'q:workout', 100, 0, clock);
    assert.equal(g3.xp, 100);
    assert.equal(g3.state.totalXp, MAX_U + 100);
    assert.equal(store.addFlow(a.id, { xp: 3, at: clock }).state.totalXp, MAX_U + 103);

    // Legacy undeclared holder already above Lv 5 keeps 100% of XP, earns 0 more until declaring
    const b = store.createGuest('tok-cap-b');
    setXp(b.id, 1000);
    const before = store.stateOf(b.id);
    assert.ok(before.level > DECLARE_MIN_LEVEL);
    assert.equal(before.needsDeclaration, true);
    assert.equal(store.grantDeed(b.id, 'q:library', 40, 0, clock).state.totalXp, 1000, 'never lowered, never raised');
    assert.equal(store.addFlow(b.id, { xp: 9, at: clock }).state.totalXp, 1000);
    assert.equal(store.declareDepartment(b.id, 'math', DECLARE_MIN_LEVEL, clock).state.totalXp, 1000);
    assert.equal(store.grantDeed(b.id, 'q:the-joe', 40, 0, clock).state.totalXp, 1040);
  } finally {
    store.close();
  }
});

test('guest -> account merge with neither side declared never loses existing XP and never climbs past Lv 5; a declared side merges uncapped', () => {
  const t = 1_700_000_000_000;
  const store = openYearStore({ file: ':memory:', now: () => t });
  try {
    const MAX_U = totalXpForLevel(DECLARE_MIN_LEVEL);
    const setXp = (id, xp) => store.db.prepare('UPDATE holders SET total_xp = ? WHERE id = ?').run(xp, id);

    // 300 + 200 flow XP, both undeclared -> capped at 360
    const a1 = store.account('pid-merge-1');
    const g1 = store.createGuest('tok-merge-1');
    setXp(a1.id, 300); setXp(g1.id, 200);
    const m1 = store.mergeGuestToAccount(g1.id, a1.id, t);
    assert.equal(m1.merged, true);
    assert.equal(m1.state.totalXp, MAX_U);
    assert.equal(m1.state.needsDeclaration, true);

    // Small sums stay summed
    const a2 = store.account('pid-merge-2');
    const g2 = store.createGuest('tok-merge-2');
    setXp(a2.id, 100); setXp(g2.id, 50);
    assert.equal(store.mergeGuestToAccount(g2.id, a2.id, t).state.totalXp, 150);

    // Legacy guest above Lv 5 keeps its XP; legacy account above Lv 5 keeps its XP
    const a3 = store.account('pid-merge-3');
    const g3 = store.createGuest('tok-merge-3');
    setXp(a3.id, 100); setXp(g3.id, 900);
    assert.equal(store.mergeGuestToAccount(g3.id, a3.id, t).state.totalXp, 900);
    const a4 = store.account('pid-merge-4');
    const g4 = store.createGuest('tok-merge-4');
    setXp(a4.id, 700); setXp(g4.id, 200);
    assert.equal(store.mergeGuestToAccount(g4.id, a4.id, t).state.totalXp, 700);

    // A declared guest: merged in full and the department carries over
    const a5 = store.account('pid-merge-5');
    const g5 = store.createGuest('tok-merge-5');
    setXp(a5.id, 300); setXp(g5.id, 400);
    assert.equal(store.declareDepartment(g5.id, 'geology', DECLARE_MIN_LEVEL, t).ok, true);
    const m5 = store.mergeGuestToAccount(g5.id, a5.id, t);
    assert.equal(m5.state.totalXp, 700);
    assert.equal(m5.state.department, 'geology');
    assert.equal(m5.state.needsDeclaration, false);

    // Course completion unlocked BY an undeclared merge: keeps earned completion XP up to MAX_U, and course_completions.xp matches
    const a6 = store.account('pid-merge-6');
    const g6 = store.createGuest('tok-merge-6');
    for (let d = 0; d < 4; d++) assert.equal(store.recordCourseSession(a6.id, 'cse-1', 0, t - (4 - d) * 86400000).ok, true);
    assert.equal(store.stateOf(a6.id).totalXp, 100);
    assert.equal(store.grantDeed(g6.id, 'q:advising', 40, 0, t).granted, true);
    const m6 = store.mergeGuestToAccount(g6.id, a6.id, t);
    assert.equal(m6.completedCourses.length, 1);
    assert.equal(m6.completedCourses[0].courseId, 'cse-1');
    assert.equal(m6.completedCourses[0].xp, 60);
    assert.equal(m6.state.totalXp, 200);
    assert.equal(m6.state.credits, 3);
    assert.equal(store.db.prepare("SELECT xp FROM course_completions WHERE holder = ? AND course_id = 'cse-1'").get(a6.id).xp, 60);

    // Course completion unlocked BY an undeclared merge crossing Lv 5: caps cleanly at exact 360 and records exact kept XP (20)
    const a7 = store.account('pid-merge-7');
    const g7 = store.createGuest('tok-merge-7');
    for (let d = 0; d < 4; d++) assert.equal(store.recordCourseSession(a7.id, 'cse-1', 0, t - (4 - d) * 86400000).ok, true);
    setXp(a7.id, 300);
    assert.equal(store.grantDeed(g7.id, 'q:advising', 40, 0, t).granted, true);
    const m7 = store.mergeGuestToAccount(g7.id, a7.id, t);
    assert.equal(m7.completedCourses.length, 1);
    assert.equal(m7.completedCourses[0].xp, 20);
    assert.equal(m7.state.totalXp, MAX_U);
    assert.equal(m7.state.credits, 3);
    assert.equal(store.db.prepare("SELECT xp FROM course_completions WHERE holder = ? AND course_id = 'cse-1'").get(a7.id).xp, 20);

    // Legacy >360 undeclared account unlocking a course via merge: keeps 500 XP, awards +3 credits, records 0 completion XP
    const a8 = store.account('pid-merge-8');
    const g8 = store.createGuest('tok-merge-8');
    for (let d = 0; d < 4; d++) assert.equal(store.recordCourseSession(a8.id, 'cse-1', 0, t - (4 - d) * 86400000).ok, true);
    setXp(a8.id, 500);
    assert.equal(store.grantDeed(g8.id, 'q:advising', 40, 0, t).granted, true);
    const m8 = store.mergeGuestToAccount(g8.id, a8.id, t);
    assert.equal(m8.completedCourses.length, 1);
    assert.equal(m8.completedCourses[0].xp, 0);
    assert.equal(m8.state.totalXp, 500);
    assert.equal(m8.state.credits, 3);
    assert.equal(store.db.prepare("SELECT xp FROM course_completions WHERE holder = ? AND course_id = 'cse-1'").get(a8.id).xp, 0);

    // Legacy >360 undeclared GUEST with banked course completion signing into a fresh empty account keeps 100% of XP (500 & 400)
    for (const [idx, legacyTotal] of [[9, 500], [10, 400]]) {
      const aL = store.account(`pid-merge-${idx}`);
      const gL = store.createGuest(`tok-merge-${idx}`);
      for (let d = 0; d < 4; d++) assert.equal(store.recordCourseSession(gL.id, 'cse-1', 0, t - (4 - d) * 86400000).ok, true);
      assert.equal(store.grantDeed(gL.id, 'q:advising', 40, 0, t).granted, true);
      assert.equal(store.checkCourseCompletions(gL.id, t).completedCourses.length, 1);
      setXp(gL.id, legacyTotal);
      const mL = store.mergeGuestToAccount(gL.id, aL.id, t);
      assert.equal(mL.merged, true);
      assert.equal(mL.state.totalXp, legacyTotal, `legacy guest ${legacyTotal} must lose 0 XP on empty-account merge`);
      assert.equal(mL.state.credits, 3);
      assert.equal(store.db.prepare("SELECT xp FROM course_completions WHERE holder = ? AND course_id = 'cse-1'").get(aL.id).xp, 60);
    }
  } finally {
    store.close();
  }
});

test('STUDENT_GATE=1 with hub.auth: visitors refused (code visitor) on class/declare/quest/talk, earn 0 walking/minute/discovery XP, never see the Lv-5 Declare window; student status changes resync and cancel an open class', async () => {
  const ctx = await startTestServer({ classDurationMs: 5000, classCooldownMs: 0, env: { STUDENT_GATE: '1' } });
  const students = new Set();
  const hooks = [];
  ctx.hub.auth = {
    gate: true,
    isStudent: (c) => students.has(c?.id),
    canStudy: (c) => students.has(c?.id),
    onChange(fn) { hooks.push(fn); return () => { const i = hooks.indexOf(fn); if (i >= 0) hooks.splice(i, 1); }; },
  };
  const fire = (id, student) => {
    if (student) students.add(id); else students.delete(id);
    const conn = ctx.hub.conns.get(id);
    for (const fn of [...hooks]) fn(conn, { student });
  };
  const v = await connectClient(ctx.srv.url);
  try {
    v.send({ t: 'year_hello' });
    const st0 = await until(() => v.lastState, 5000, 'visitor state');
    assert.equal(st0.canStudy, false);
    assert.equal(st0.needsDeclaration, false);
    assert.equal(hooks.length, 1, 'hub.auth.onChange bound lazily (hub.auth attached after year)');
    const holderId = ctx.year.holderOf(v.id).holderId;

    // Visitor walks onto campus (building discovery range) and idles a minute: 0 XP, 0 metres, 0 minutes, 0 discoveries
    const cse = ctx.year.campus.departments.get('cse');
    await moveAndWalk(v, ctx.hub, cse.x, cse.z, (ms) => ctx.advance(ms));
    ctx.advance(61_000);
    ctx.hub.tickOnce();
    await sleep(30);
    const sv = ctx.year.store.stateOf(holderId);
    assert.equal(sv.totalXp, 0);
    assert.equal(sv.metres, 0);
    assert.equal(sv.minutes, 0);
    assert.equal(sv.discovered.buildings + sv.discovered.landmarks + sv.discovered.npcs, 0);

    // Every study action is refused with code visitor
    for (const frame of [
      { t: 'year_class_start', deptId: 'cse' },
      { t: 'year_declare', deptId: 'cse' },
      { t: 'year_quest', id: 'first-building' },
      { t: 'year_talk', npcId: 'lake-groundskeeper' },
    ]) {
      v.clear();
      v.send(frame);
      await until(() => v.find((m) => m.t === 'year_err' && m.code === 'visitor'), 5000, `${frame.t} visitor`);
    }
    assert.equal(ctx.year.store.stateOf(holderId).totalXp, 0);

    // A Lv-5 visitor (existing guest progress kept) never gets needsDeclaration
    ctx.year.store.db.prepare('UPDATE holders SET total_xp = ? WHERE id = ?').run(totalXpForLevel(DECLARE_MIN_LEVEL), holderId);
    v.clear();
    v.send({ t: 'year_hello', token: st0.token });
    await until(() => v.find((m) => m.t === 'year_state' && m.level === DECLARE_MIN_LEVEL), 5000, 'lv5 visitor state');
    assert.equal(v.lastState.needsDeclaration, false, 'visitors never see the mandatory Declare window');
    assert.equal(v.lastState.canStudy, false);
    v.clear();
    v.send({ t: 'year_class_start', deptId: 'cse' });
    await until(() => v.find((m) => m.t === 'year_err' && m.code === 'visitor'), 5000, 'lv5 visitor refused');

    // Becoming a student (live sign-in) resyncs year_state at once: now the Declare window is mandatory
    ctx.advance(5000); // refill the per-connection action bucket (mocked clock)
    v.clear();
    fire(v.id, true);
    await until(() => v.lastState.canStudy === true && v.lastState.needsDeclaration === true, 5000, 'student resync');
    v.clear();
    v.send({ t: 'year_class_start', deptId: 'cse' });
    await until(() => v.find((m) => m.t === 'year_err' && m.code === 'must_declare_major'), 5000, 'student must declare');
    v.send({ t: 'year_declare', deptId: 'english' });
    await until(() => v.lastState.department === 'english' && v.lastState.needsDeclaration === false, 5000, 'student declared');

    // Student starts a class; losing student status (sign-out hook) cancels it with reason visitor
    v.clear();
    v.send({ t: 'year_class_start', deptId: 'cse' });
    await until(() => v.find((m) => m.t === 'year_class' && m.state === 'started'), 5000, 'class started');
    fire(v.id, false);
    const can1 = await until(() => v.find((m) => m.t === 'year_class' && m.state === 'cancelled'), 5000, 'class cancelled on revoke');
    assert.equal(can1.reason, 'visitor');
    await until(() => v.lastState.canStudy === false && v.lastState.activeClass === null, 5000, 'visitor resync');

    // Status lost without a hook (e.g. admin deletion seen on the next poll): the next tick cancels the class
    fire(v.id, true);
    await until(() => v.lastState.canStudy === true, 5000, 'student again');
    ctx.advance(5000);
    v.clear();
    v.send({ t: 'year_class_start', deptId: 'cse' });
    await until(() => v.find((m) => m.t === 'year_class' && m.state === 'started'), 5000, 'class started again');
    students.delete(v.id);
    ctx.hub.tickOnce();
    const can2 = await until(() => v.find((m) => m.t === 'year_class' && m.state === 'cancelled'), 5000, 'class cancelled on tick');
    assert.equal(can2.reason, 'visitor');
    assert.equal(ctx.year.store.stateOf(holderId).classesCount, 0, 'no session recorded for cancelled classes');
  } finally {
    await v.close();
    await ctx.stop();
  }
  assert.equal(hooks.length, 0, 'close() unsubscribes from hub.auth.onChange');
});

test('STUDENT_GATE=1 without hub.auth fails closed (everyone a visitor); STUDENT_GATE off with hub.auth gate off changes nothing', async () => {
  const ctx = await startTestServer({ classDurationMs: 0, classCooldownMs: 0, env: { STUDENT_GATE: '1' } });
  const c = await connectClient(ctx.srv.url);
  try {
    c.send({ t: 'year_hello' });
    const st = await until(() => c.lastState, 5000, 'state');
    assert.equal(st.canStudy, false);
    assert.equal(st.needsDeclaration, false);
    const cse = ctx.year.campus.departments.get('cse');
    await moveAndWalk(c, ctx.hub, cse.x, cse.z, (ms) => ctx.advance(ms));
    c.clear();
    c.send({ t: 'year_class_start', deptId: 'cse' });
    await until(() => c.find((m) => m.t === 'year_err' && m.code === 'visitor'), 5000, 'visitor without hub.auth');
    assert.equal(ctx.year.store.stateOf(ctx.year.holderOf(c.id).holderId).totalXp, 0, 'no walking XP');
  } finally {
    await c.close();
    await ctx.stop();
  }

  const ctx2 = await startTestServer({ classDurationMs: 0, classCooldownMs: 0 });
  ctx2.hub.auth = { gate: false, isStudent: () => false, canStudy: () => true, onChange: () => () => {} };
  const d = await connectClient(ctx2.srv.url);
  try {
    d.send({ t: 'year_hello' });
    const st = await until(() => d.lastState, 5000, 'state');
    assert.equal(st.canStudy, true);
    const cse = ctx2.year.campus.departments.get('cse');
    await moveAndWalk(d, ctx2.hub, cse.x, cse.z, (ms) => ctx2.advance(ms));
    d.clear();
    d.send({ t: 'year_class_start', deptId: 'cse' });
    await until(() => d.find((m) => m.t === 'year_class' && m.state === 'completed'), 5000, 'class works with gate off');
    assert.ok(d.lastState.totalXp > 0);
  } finally {
    await d.close();
    await ctx2.stop();
  }
});

test('two simultaneous tabs on same holder: zero double counting on quests, NPCs, active minutes, walking, and same-day course sessions; live sync across tabs', async () => {
  const ctx = await startTestServer({ classDurationMs: 200, classCooldownMs: 1000 });
  const a = await connectClient(ctx.srv.url);
  const b = await connectClient(ctx.srv.url);
  try {
    a.send({ t: 'year_hello' });
    const stA = await until(() => a.lastState, 5000, 'tab A state');
    const token = stA.token;

    // Tab B attaches with the exact same per-origin guest token (same browser profile, two tabs!)
    b.send({ t: 'year_hello', token });
    await until(() => b.lastState, 5000, 'tab B state');

    // Place both tabs near Hector (lake-groundskeeper)
    const hector = ctx.year.campus.resolveNpc('Hector');
    await moveAndWalk(a, ctx.hub, hector.x, hector.z, (ms) => ctx.advance(ms));
    await moveAndWalk(b, ctx.hub, hector.x, hector.z, (ms) => ctx.advance(ms));

    const xpBeforeNpc = a.lastState.totalXp;
    a.clear(); b.clear();
    // Both tabs send year_talk for Hector simultaneously!
    a.send({ t: 'year_talk', npcId: 'lake-groundskeeper' });
    b.send({ t: 'year_talk', npcId: 'lake-groundskeeper' });
    await until(() => a.lastState.totalXp >= xpBeforeNpc + SERVER_XP_RULES.npc, 5000, 'tab A npc xp');
    await until(() => b.lastState.totalXp >= xpBeforeNpc + SERVER_XP_RULES.npc, 5000, 'tab B synced npc xp');
    await sleep(60);
    assert.equal(a.lastState.totalXp, xpBeforeNpc + SERVER_XP_RULES.npc, 'NPC deed paid ONCE across two tabs');
    assert.equal(b.lastState.totalXp, xpBeforeNpc + SERVER_XP_RULES.npc, 'Tab B shows exact same total');
    assert.equal(a.lastState.discovered.npcs, 1);

    // Active minute passes with BOTH tabs open -> paid ONCE (+2 XP, 1 minute), never 2x!
    const minBefore = a.lastState.minutes;
    const xpBeforeMin = a.lastState.totalXp;
    ctx.advance(61_000);
    ctx.hub.tickOnce();
    await until(() => a.lastState.minutes === minBefore + 1 && b.lastState.minutes === minBefore + 1, 5000, 'minute synced');
    assert.equal(a.lastState.totalXp, xpBeforeMin + SERVER_XP_RULES.perMinute, 'active minute paid ONCE');
    assert.equal(b.lastState.totalXp, xpBeforeMin + SERVER_XP_RULES.perMinute);

    // Move both tabs to CSE building and fire year_class_start from BOTH tabs simultaneously
    ctx.advance(3000);
    const cse = ctx.year.campus.departments.get('cse');
    await moveAndWalk(a, ctx.hub, cse.x, cse.z, (ms) => ctx.advance(ms));
    await moveAndWalk(b, ctx.hub, cse.x, cse.z, (ms) => ctx.advance(ms));
    const xpBeforeClass = a.lastState.totalXp;
    a.clear(); b.clear();
    a.send({ t: 'year_class_start', deptId: 'cse' });
    b.send({ t: 'year_class_start', deptId: 'cse' });
    await until(() => b.find((m) => m.t === 'year_err' && m.code === 'class_in_progress') || a.find((m) => m.t === 'year_err' && m.code === 'class_in_progress'), 5000, 'second tab class blocked');
    ctx.advance(250);
    ctx.hub.tickOnce();
    await until(() => a.lastState.todaySessions === 1 && b.lastState.todaySessions === 1, 5000, 'session synced to both tabs');
    assert.equal(a.lastState.totalXp, xpBeforeClass + SERVER_XP_RULES.sessionXp, 'session XP paid ONCE across two tabs');
    assert.equal(b.lastState.totalXp, xpBeforeClass + SERVER_XP_RULES.sessionXp);
    assert.equal(a.lastState.credits, 0, 'single session gives 0 credits');
    assert.equal(a.lastState.courseSessions['cse-1']?.count, 1);
    assert.equal(b.lastState.courseSessions['cse-1']?.count, 1);

    // Tab B tries to attend CSE again on the same day -> blocked with course_done_today!
    ctx.advance(1500);
    b.clear();
    b.send({ t: 'year_class_start', deptId: 'cse' });
    await until(() => b.find((m) => m.t === 'year_err' && m.code === 'course_done_today'), 5000, 'Tab B blocked by same-day course cap');
  } finally {
    await a.close();
    await b.close();
    await ctx.stop();
  }
});

test('guest -> account merge never double-counts deeds or courses, enforces daily session caps across merged guests, and forget(pid) deletes all course rows cleanly', () => {
  let t = 1_700_000_000_000;
  const store = openYearStore({ file: ':memory:', now: () => t });
  try {
    const g = store.createGuest('hash-guest-1');
    const g2 = store.createGuest('hash-guest-2');
    const a = store.account('pid_acct_001');

    // Both guest and account already completed nevadafit (+80 XP, +1 credit)
    store.grantDeed(g.id, 'q:nevadafit', 80, 1, t);
    store.grantDeed(a.id, 'q:nevadafit', 80, 1, t);
    // Guest completes advising (+40 XP, 0 cr) + 4 distinct Reno days of cse-1 (+100 session XP + 60 course XP + 3 cr)
    // + extra errands to reach Level 5 and declares CSE!
    store.grantDeed(g.id, 'q:advising', 40, 0, t);
    store.grantDeed(g.id, 'q:workout', 100, 0, t);
    for (let d = 0; d < 4; d++) {
      const r = store.recordCourseSession(g.id, 'cse-1', 0, t + d * 86_400_000);
      assert.equal(r.ok, true);
    }
    assert.equal(store.stateOf(g.id).coursesCompleted.includes('cse-1'), true);
    assert.equal(store.stateOf(g.id).credits, 1 + 3);
    const dec = store.declareDepartment(g.id, 'cse', 5, t + 4 * 86_400_000);
    assert.equal(dec.ok, true);

    const m = store.mergeGuestToAccount(g.id, a.id, t + 4 * 86_400_000 + 100);
    assert.equal(m.merged, true);
    // Account had 80 XP + 1 cr; guest adds advising (40) + workout (100) + 4 sessions (100) + cse-1 completion (60, 3 cr), NOT duplicate nevadafit!
    assert.equal(m.state.totalXp, 80 + 40 + 100 + 100 + 60);
    assert.equal(m.state.credits, 1 + 3);
    assert.equal(m.state.coursesCompleted.includes('cse-1'), true);
    assert.equal(m.state.department, 'cse');

    // Multi-guest daily cap anti-exploit: account takes 2 sessions on day 10 (math-1 + econ-1), while guest g2 ALSO takes 2 sessions on day 10 (english-1 + geology-1).
    // Merging g2 into account MUST NOT bypass MAX_DAILY_SESSIONS (2/day) for day 10!
    const day10 = t + 10 * 86_400_000;
    assert.equal(store.recordCourseSession(a.id, 'math-1', 0, day10).ok, true);
    assert.equal(store.recordCourseSession(a.id, 'econ-1', 0, day10 + 1000).ok, true);
    assert.equal(store.recordCourseSession(g2.id, 'english-1', 0, day10).ok, true);
    assert.equal(store.recordCourseSession(g2.id, 'geology-1', 0, day10 + 1000).ok, true);
    const mG2 = store.mergeGuestToAccount(g2.id, a.id, day10 + 2000);
    assert.equal(mG2.merged, true);
    assert.equal(mG2.state.courseSessions['english-1'], undefined, 'day-10 overflow session from second guest rejected by daily cap');
    assert.equal(mG2.state.courseSessions['geology-1'], undefined, 'day-10 overflow session from second guest rejected by daily cap');

    // Tier-2 prereq guard during merge: if guest completed nursing-1 on Days 20-23 + started nursing-2 on Day 24,
    // while account already maxed MAX_DAILY_SESSIONS on Days 20-23, nursing-1 cannot complete on merge so nursing-2 MUST NOT orphan!
    const g3 = store.createGuest('hash-guest-3');
    const day20 = t + 20 * 86_400_000;
    store.grantDeed(g3.id, 'q:advising', 40, 0, day20);
    for (let d = 0; d < 4; d++) {
      const td = day20 + d * 86_400_000;
      assert.equal(store.recordCourseSession(a.id, 'journalism-1', 0, td).ok, true);
      assert.equal(store.recordCourseSession(a.id, 'nres-1', 0, td + 1000).ok, true);
      assert.equal(store.recordCourseSession(g3.id, 'nursing-1', 0, td).ok, true);
    }
    assert.equal(store.stateOf(g3.id).coursesCompleted.includes('nursing-1'), true);
    assert.equal(store.recordCourseSession(g3.id, 'nursing-2', 0, day20 + 4 * 86_400_000).ok, true);
    const mG3 = store.mergeGuestToAccount(g3.id, a.id, day20 + 5 * 86_400_000);
    assert.equal(mG3.merged, true);
    assert.equal(mG3.state.coursesCompleted.includes('nursing-1'), false);
    assert.equal(mG3.state.courseSessions['nursing-2'], undefined, 'tier-2 session not orphaned when prereq blocked by daily cap');

    // Re-merging is idempotent (no-op)
    const m2 = store.mergeGuestToAccount(g.id, a.id, day10 + 3000);
    assert.equal(m2.merged, false);

    // Account deletion removes account + merged guest + course_sessions + course_completions cleanly
    assert.equal(store.forgetAccount('pid_acct_001'), true);
    assert.equal(store.stateOf(a.id), null);
    assert.equal(store.guest('hash-guest-1'), null);
    assert.equal(store.guest('hash-guest-2'), null);
    assert.equal(Number(store.db.prepare('SELECT COUNT(*) AS n FROM course_sessions').get().n), 0);
    assert.equal(Number(store.db.prepare('SELECT COUNT(*) AS n FROM course_completions').get().n), 0);
  } finally {
    store.close();
  }
});

test('ambient bots receive real UNR departments + sim:true in year_acad while real players get sim:false and look.body (#158) is untouched', async () => {
  const ctx = await startTestServer();
  const sim = createAmbientSim(ctx.hub, { AMBIENT: '1', AMBIENT_SEED: '20261205', AMBIENT_MIN: '4', AMBIENT_MAX: '4' }, { warm: false, prefill: 4 });
  const a = await connectClient(ctx.srv.url);
  const b = await connectClient(ctx.srv.url);
  try {
    a.send({ t: 'year_hello' });
    b.send({ t: 'year_hello' });
    await until(() => a.lastState && b.lastState, 5000, 'both states');

    // Place a, b, and a bot near The Quad (141, 518)
    const bot = [...ctx.hub.bots.values()][0];
    assert.ok(bot, 'ambient bot exists');
    assert.ok(typeof bot.look.body === 'string' && bot.look.body.length > 0, '#158: bot still carries look.body');
    bot.pos.x = 141; bot.pos.z = 518; bot.entry.x = 141; bot.entry.z = 518;
    a.send({ t: 's', p: [141, 0, 518, 0, 0, FLAG_GROUNDED], seq: 1 });
    b.send({ t: 's', p: [143, 0, 518, 0, 0, FLAG_GROUNDED], seq: 1 });
    await waitPos(ctx.hub, a.id, 141, 518);
    await waitPos(ctx.hub, b.id, 143, 518);
    ctx.hub.tickOnce();
    ctx.hub.tickOnce();

    await a.waitFor(() => a.acad.has(b.id) && a.acad.has(bot.id), 5000, 'year_acad for peer and bot');
    const peerAcad = a.acad.get(b.id);
    const botAcad = a.acad.get(bot.id);
    assert.equal(peerAcad.sim, false, 'real player marked sim:false');
    assert.equal(peerAcad.standing, 'freshman');
    assert.equal(peerAcad.dept, null);
    assert.equal(botAcad.sim, true, 'ambient bot marked sim:true');
    if (bot.level >= DECLARE_MIN_LEVEL) {
      assert.ok(DEPARTMENTS.some((d) => d.id === botAcad.dept), 'level >= 5 bot has a real UNR department');
    } else {
      assert.equal(botAcad.dept, null, 'level < 5 bot is Undeclared');
    }
    // Verify join frame for bot never leaked a sim field (protocol #158/#196 preserved)
    const botJoin = a.find((m) => m.t === 'join' && m.id === bot.id);
    assert.ok(botJoin, 'received join for bot');
    assert.equal('sim' in botJoin, false, 'join frame itself unchanged');
    assert.ok(typeof botJoin.look?.body === 'string', 'join frame keeps look.body');
  } finally {
    sim.close();
    await a.close();
    await b.close();
    await ctx.stop();
  }
});

test('security hardening: oversize (>512B) client lv frame blocked even without year_hello, prototype quest keys rejected, stale guests pruned on startup', async () => {
  const ctx = await startTestServer();
  // Client connects and NEVER sends year_hello, then sends an oversize padded {t:'lv'} frame (>512B, <4096B)
  const attacker = await connectClient(ctx.srv.url);
  try {
    const paddedLv = JSON.stringify({ t: 'lv', level: 2 }) + ' '.repeat(600);
    attacker.ws.send(paddedLv);
    await until(() => ctx.year.stats.blockedClientLv >= 1, 5000, 'oversize padded lv frame blocked');
    assert.equal(ctx.hub.entity(attacker.id).level, 1, 'oversize padded lv frame must NOT raise level');
    assert.ok(ctx.year.stats.blockedClientLv >= 1, 'oversize padded lv frame counted as blocked');

    // Oversize year_* frame (>512B) rejected cleanly with too_large
    attacker.send({ t: 'year_hello' });
    await until(() => attacker.lastState, 5000, 'attacker state');
    attacker.clear();
    attacker.ws.send(JSON.stringify({ t: 'year_quest', id: 'nevadafit', pad: 'x'.repeat(600) }));
    await until(() => attacker.find((m) => m.t === 'year_err' && m.code === 'too_large'), 5000, 'too_large error');

    // Prototype key on QUEST_REWARDS rejected as unknown_quest
    attacker.clear();
    attacker.send({ t: 'year_quest', id: 'toString' });
    await until(() => attacker.find((m) => m.t === 'year_err' && m.code === 'unknown_quest'), 5000, 'prototype key rejected');
  } finally {
    await attacker.close();
    await ctx.stop();
  }

  // Verify stale guest rows (>60 d, GUEST_TTL_MS) are pruned on startup while recent & live guests SURVIVE!
  let preClock = 1_700_000_000_000;
  const dir = mkdtempSync(path.join(os.tmpdir(), 'unr-year-prune-'));
  const dbFile = path.join(dir, 'year.sqlite');
  const pre = openYearStore({ file: dbFile, now: () => preClock });
  const staleG = pre.createGuest('stale_guest_hash_001');
  pre.grantDeed(staleG.id, 'q:first-building', 60, 0, preClock);
  // 55 days later, a recent guest earns a deed (only 10 days old when server boots at day 65)
  preClock += 55 * 86_400_000;
  const recentG = pre.createGuest('recent_guest_hash_002');
  pre.grantDeed(recentG.id, 'q:first-building', 60, 0, preClock);
  pre.close();

  // Boot server at day 65 (stale = 65 d old > 60 d TTL -> pruned; recent = 10 d old < 60 d TTL -> MUST survive!)
  let srvClock = 1_700_000_000_000 + 65 * 86_400_000;
  const ctx2 = await startTestServer({ dbFile, now: () => srvClock });
  const liveGuest = await connectClient(ctx2.srv.url);
  try {
    assert.equal(ctx2.year.store.guest('stale_guest_hash_001'), null, 'stale (>60 d) guest row pruned on startup');
    const kept = ctx2.year.store.guest('recent_guest_hash_002');
    assert.ok(kept, 'recent (10 d) guest row MUST survive startup prune');
    assert.equal(ctx2.year.store.stateOf(kept.id).totalXp, 60, 'recent guest deeds intact after startup prune');
    assert.equal(ctx2.year.campus.landmarkCount, 21, 'all 21 landmarks resolved from world.json');

    // Live guest tab survives an hourly prune sweep 1 hour later
    liveGuest.send({ t: 'year_hello' });
    const liveSt = await until(() => liveGuest.lastState, 5000, 'live guest state');
    assert.equal(liveSt.holderKind, 'guest');
    srvClock += 3_600_000;
    const prunedAfterHour = ctx2.year.store.pruneGuests(srvClock - GUEST_TTL_MS);
    assert.equal(prunedAfterHour, 0, 'hourly prune deletes zero active/recent guests');
    assert.ok(ctx2.year.store.guest('recent_guest_hash_002'), 'recent guest still present after hourly prune');
    assert.ok(ctx2.year.holderOf(liveGuest.id), 'live guest holder survives hourly prune');
  } finally {
    await liveGuest.close();
    await ctx2.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('two-tab lease handoff (idle Tab A -> walking Tab B), class disconnect sync, page-load guest merge + unstranding sibling tab, and live forget(pid)', async () => {
  const ctx = await startTestServer({ classDurationMs: 2000, classCooldownMs: 0 });
  const a = await connectClient(ctx.srv.url);
  const b = await connectClient(ctx.srv.url);
  try {
    a.send({ t: 'year_hello' });
    const stA = await until(() => a.lastState, 5000, 'tab A state');
    const token = stA.token;
    b.send({ t: 'year_hello', token });
    await until(() => b.lastState, 5000, 'tab B state');

    // Tab A stays completely idle for >3s while Tab B walks ~45m -> lease transfers cleanly to Tab B!
    ctx.advance(4000);
    const startX = 140, startZ = 510;
    const hadPosB = !!ctx.hub.entity(b.id)?.mv?.pos;
    b.send({ t: 'tp', to: [startX, startZ] });
    await waitTeleportReady(ctx.hub, b.id, startX, startZ);
    b.send({ t: 's', p: [startX, 0, startZ, 0, 0, FLAG_GROUNDED], seq: 1 });
    await waitPos(ctx.hub, b.id, startX, startZ, { requireTpClear: hadPosB });
    ctx.hub.tickOnce();
    for (let i = 1; i <= 18; i++) {
      ctx.advance(600);
      const nx = startX + i * 3;
      b.send({ t: 's', p: [nx, 0, startZ, 0, 3, FLAG_GROUNDED], seq: 1 + i });
      await waitPos(ctx.hub, b.id, nx, startZ);
      ctx.hub.tickOnce();
    }
    await b.waitFor(() => b.lastState.metres >= 50 && b.lastState.totalXp >= 2, 5000, 'tab B walking XP & metres after lease handoff');
    assert.ok(b.lastState.metres >= 50, 'walking in Tab B while Tab A is idle accrues metres');
    assert.equal(a.lastState.totalXp, b.lastState.totalXp, 'Tab A synced exact walking XP from Tab B');

    // Start a timed class on Tab B, then disconnect Tab B -> Tab A must receive cancelled AND activeClass: null!
    ctx.advance(3000);
    const cse = ctx.year.campus.departments.get('cse');
    await moveAndWalk(b, ctx.hub, cse.x, cse.z, (ms) => ctx.advance(ms));
    a.clear(); b.clear();
    b.send({ t: 'year_class_start', deptId: 'cse' });
    await until(() => a.lastState?.activeClass?.deptId === 'cse', 5000, 'Tab A sees activeClass started');
    a.clear();
    await b.close();
    await until(() => a.find((m) => m.t === 'year_class' && m.state === 'cancelled') && a.lastState?.activeClass === null, 5000, 'Tab A cleared activeClass when Tab B closed');

    // Earn a deed on guest Tab A, then attach a signed-in socket C (simulating hello.auth already bound on join)
    // and send year_hello(token) -> C immediately gets merged XP, and unsigned-in Tab A is unstranded on a fresh guest!
    const hector = ctx.year.campus.resolveNpc('Hector');
    await moveAndWalk(a, ctx.hub, hector.x, hector.z, (ms) => ctx.advance(ms));
    a.send({ t: 'year_talk', npcId: 'lake-groundskeeper' });
    await until(() => a.lastState.discovered.npcs === 1, 5000, 'guest Tab A earned Hector talk');
    const guestXp = a.lastState.totalXp;
    assert.ok(guestXp >= SERVER_XP_RULES.npc);

    const c = await connectClient(ctx.srv.url);
    try {
      // Simulate signed-in account attached on connection C before year_hello(token) arrives
      const connC = ctx.hub.conns.get(c.id);
      connC.account = { pid: 'pid_live_merge_01', name: 'WolfPack1' };
      ctx.hub.tickOnce();
      await until(() => c.lastState, 5000, 'signed-in C initial account state');
      assert.equal(c.lastState.totalXp, 0, 'fresh account starts at 0 XP before guest merge');

      a.clear(); c.clear();
      c.send({ t: 'year_hello', token });
      await until(() => c.lastState && c.lastState.totalXp === guestXp, 5000, 'C immediately gets merged guest XP (never stale)');
      assert.equal(c.lastState.discovered.npcs, 1, 'merged guest deeds immediately visible on C');

      // Unsigned-in sibling guest Tab A must have been unstranded onto a fresh guest holder (token issued, level 1)
      await until(() => a.find((m) => m.t === 'year_state' && typeof m.token === 'string' && m.token !== token), 5000, 'Tab A re-bound to fresh guest');
      assert.equal(a.lastState.level, 1);
      assert.equal(a.lastState.totalXp, 0);

      // Account deletion (forget) after chat dropDeleted clears conn.account: resets live socket C to Level 1 guest & never recreates account
      connC.account = null;
      assert.equal(ctx.year.forget('pid_live_merge_01'), true);
      await until(() => c.find((m) => m.t === 'year_state' && m.reason === 'account_deleted'), 5000, 'C reset after forget(pid)');
      assert.equal(ctx.hub.entity(c.id).level, 1, 'live socket level reset to 1 on account delete');
      assert.equal(c.lastState.holderKind, 'guest');
      assert.equal(c.lastState.totalXp, 0);
      ctx.hub.tickOnce();
      assert.equal(ctx.year.store.forgetAccount('pid_live_merge_01'), false, 'deleted account is NOT recreated on subsequent tick');
    } finally {
      await c.close();
    }
  } finally {
    await a.close();
    await b.close();
    await ctx.stop();
  }
});

test('same-tick teleport + position + claim cannot bypass WALK_AFTER_TP_M for quests or course sessions', async () => {
  const ctx = await startTestServer({ classDurationMs: 0, classCooldownMs: 0 });
  const c = await connectClient(ctx.srv.url);
  try {
    c.send({ t: 'year_hello' });
    await until(() => c.lastState, 5000, 'initial year_state');
    // Walk 10 m legitimately on foot near origin so st.sinceTp >= 8 m before attempting same-tick teleport exploit
    await moveAndWalk(c, ctx.hub, 0, 0, (ms) => ctx.advance(ms));

    // Attempt 1: send tp + s + year_quest('advising') in the SAME tick (no hub.tickOnce() between tp and claim!)
    ctx.advance(2500);
    const psac = ctx.year.campus.placeByName.get('william n pennington student achievement center');
    c.clear();
    c.send({ t: 'tp', to: [psac.x, psac.z] });
    c.send({ t: 's', p: [psac.x, 0, psac.z, 0, 0, FLAG_GROUNDED], seq: 100 });
    c.send({ t: 'year_quest', id: 'advising' });
    await until(() => c.find((m) => m.t === 'year_err' && m.code === 'must_walk_to_quest'), 5000, 'same-tick tp+quest blocked');
    assert.equal(c.lastState.questsDone.includes('advising'), false);

    // Attempt 2: walk 10 m elsewhere, then send tp + s + year_class_start('cse') in the SAME tick!
    ctx.advance(2500);
    await moveAndWalk(c, ctx.hub, 10, 10, (ms) => ctx.advance(ms));
    ctx.advance(2500);
    const cse = ctx.year.campus.departments.get('cse');
    c.clear();
    c.send({ t: 'tp', to: [cse.x, cse.z] });
    c.send({ t: 's', p: [cse.x, 0, cse.z, 0, 0, FLAG_GROUNDED], seq: 200 });
    c.send({ t: 'year_class_start', deptId: 'cse' });
    await until(() => c.find((m) => m.t === 'year_err' && m.code === 'must_walk_to_building'), 5000, 'same-tick tp+session blocked');
    assert.equal(c.lastState.todaySessions, 0);
  } finally {
    await c.close();
    await ctx.stop();
  }
});

// ---- Wave 3B STORY (STORY_ENABLED=1): errands handed in to their giver, the six story-* quests ----
// review round 34 (Codex, Neon): the finds of a paid collect hand-in leave the bag on the server, with the payment or the
// hold, so a lost reply, a retry, a reload or a hold paid on declaring cannot leave them there (nor take them twice)
test('STORY: a collect handed in takes its finds with the payment, once; a held one takes them with the hold, and declaring takes nothing more', async () => {
  const bagCounts = new Map(); // conn.id -> { pebble: n }
  const takes = [];
  const ctx = await startTestServer({
    env: { STORY_ENABLED: '1' },
    getBagCount: (conn, kind) => bagCounts.get(conn.id)?.[kind] || 0,
    takeItems: (conn, kind, n) => {
      takes.push([conn.id, kind, n]);
      const b = bagCounts.get(conn.id) || {};
      if ((b[kind] || 0) < n) return 0; // all or none, as the hunt's takeItems
      b[kind] -= n;
      bagCounts.set(conn.id, b);
      return n;
    },
  });
  const a = await connectClient(ctx.srv.url);
  let c = null, c2 = null;
  try {
    // 1. a declared-or-not-yet-due student: paid, the three finds taken once
    a.send({ t: 'year_hello' });
    await a.waitFor(() => a.lastState, 5000, 'year_state a');
    bagCounts.set(a.id, { pebble: 5 });
    a.clear();
    a.send({ t: 'year_quest', id: 'collect-pebbles', handIn: true });
    await a.waitFor(() => a.find((m) => m.t === 'year_reward' && m.id === 'collect-pebbles'), 5000, 'paid');
    assert.deepEqual(takes, [[a.id, 'pebble', 3]]);
    assert.equal(bagCounts.get(a.id).pebble, 2);
    // the reply was lost: the page asks again, the server says it knew, and takes nothing more
    ctx.advance(2500);
    a.clear();
    a.send({ t: 'year_quest', id: 'collect-pebbles', handIn: true });
    await a.waitFor(() => a.find((m) => m.t === 'year_quest_done' && m.id === 'collect-pebbles'), 5000, 'already paid');
    assert.equal(takes.length, 1);

    // 2. an undeclared Lv 5 student: the claim is held and the finds go with the hold
    c = await connectClient(ctx.srv.url);
    c.send({ t: 'year_hello' });
    const first = await c.waitFor(() => c.lastState, 5000, 'year_state c');
    const holderId = ctx.year.holderOf(c.id).holderId;
    ctx.year.store.grantDeed(holderId, 'q:first-building', totalXpForLevel(DECLARE_MIN_LEVEL), 0, ctx.clock);
    await c.close(); c = null;
    c2 = await connectClient(ctx.srv.url);
    c2.send({ t: 'year_hello', token: first.token });
    await c2.waitFor(() => c2.lastState?.needsDeclaration === true, 5000, 'undeclared at Lv 5');
    bagCounts.set(c2.id, { pebble: 3 });
    c2.clear();
    c2.send({ t: 'year_quest', id: 'collect-pebbles', handIn: true });
    const held = await c2.waitFor(() => c2.find((m) => m.t === 'year_err' && m.code === 'must_declare_major'), 5000, 'held');
    assert.equal(held.held, true);
    assert.deepEqual(takes.slice(1), [[c2.id, 'pebble', 3]]);
    assert.equal(bagCounts.get(c2.id).pebble, 0);
    // asked again while due: still held, nothing more taken (the hold is checked before the bag)
    ctx.advance(2500);
    c2.clear();
    c2.send({ t: 'year_quest', id: 'collect-pebbles', handIn: true });
    await c2.waitFor(() => c2.find((m) => m.t === 'year_err' && m.code === 'must_declare_major'), 5000, 'held again');
    assert.equal(takes.length, 2);
    // declaring pays the held quest, and takes nothing more
    ctx.advance(2500);
    c2.clear();
    c2.send({ t: 'year_declare', deptId: 'english' });
    await c2.waitFor(() => c2.find((m) => m.t === 'year_reward' && m.id === 'collect-pebbles'), 5000, 'held quest paid');
    assert.equal(takes.length, 2);
    // a refused claim (finds short) takes nothing
    const b = await connectClient(ctx.srv.url);
    try {
      b.send({ t: 'year_hello' });
      await b.waitFor(() => b.lastState, 5000, 'year_state b');
      bagCounts.set(b.id, { pebble: 2 });
      b.clear();
      b.send({ t: 'year_quest', id: 'collect-pebbles', handIn: true });
      await b.waitFor(() => b.find((m) => m.t === 'year_err' && m.code === 'collect_incomplete'), 5000, 'short');
      assert.equal(takes.length, 2);
    } finally { await b.close(); }
  } finally {
    await a.close();
    await c?.close();
    await c2?.close();
    await ctx.stop();
  }
});

// review round 35 (Codex): the finds leave the bag before the quest is recorded, all or none; a take that fails records
// nothing; finds taken for a quest that then is not recorded go back; a claim without handIn (a page without the story)
// takes nothing, as on main
test('STORY: a hand-in whose finds cannot be taken records nothing; one not recorded after the take gives them back; a claim without handIn takes nothing', async () => {
  const bag = new Map(); // conn.id -> pebbles
  const log = [];
  let takeWorks = true;
  const ctx = await startTestServer({
    env: { STORY_ENABLED: '1' },
    getBagCount: (conn) => bag.get(conn.id) || 0,
    takeItems: (conn, kind, n) => {
      log.push(['take', kind, n]);
      if (!takeWorks || (bag.get(conn.id) || 0) < n) return 0;
      bag.set(conn.id, bag.get(conn.id) - n);
      return n;
    },
    returnItems: (conn, kind, n) => { log.push(['return', kind, n]); bag.set(conn.id, (bag.get(conn.id) || 0) + n); return true; },
  });
  const c = await connectClient(ctx.srv.url);
  try {
    c.send({ t: 'year_hello' });
    await c.waitFor(() => c.lastState, 5000, 'year_state');
    const holderId = ctx.year.holderOf(c.id).holderId;
    const has = (k) => ctx.year.store.hasDeed(holderId, k);
    bag.set(c.id, 3);
    // 1. the bag cannot be written: refused with try_again and its id, nothing paid, nothing taken
    takeWorks = false;
    c.clear();
    c.send({ t: 'year_quest', id: 'collect-pebbles', handIn: true });
    const busy = await c.waitFor(() => c.find((m) => m.t === 'year_err' && m.code === 'try_again'), 5000, 'try_again');
    assert.equal(busy.id, 'collect-pebbles');
    assert.equal(has('q:collect-pebbles'), false);
    assert.equal(bag.get(c.id), 3);
    assert.equal(c.find((m) => m.t === 'year_reward'), undefined);
    // 2. taken, then the deed is not written: the finds go back, nothing paid
    takeWorks = true;
    const grant = ctx.year.store.grantDeed;
    ctx.year.store.grantDeed = (h, key, ...rest) => (key === 'q:collect-pebbles' ? { granted: false, retired: true } : grant.call(ctx.year.store, h, key, ...rest));
    ctx.advance(2500);
    log.length = 0;
    c.clear();
    c.send({ t: 'year_quest', id: 'collect-pebbles', handIn: true });
    await until(() => log.length === 2, 5000, 'take then return');
    assert.deepEqual(log, [['take', 'pebble', 3], ['return', 'pebble', 3]]);
    assert.equal(bag.get(c.id), 3);
    assert.equal(has('q:collect-pebbles'), false);
    ctx.year.store.grantDeed = grant;
    // 3. a claim without handIn (a page without the story finishing at its last find): paid, nothing taken
    ctx.advance(2500);
    log.length = 0;
    c.clear();
    c.send({ t: 'year_quest', id: 'collect-pebbles' });
    await c.waitFor(() => c.find((m) => m.t === 'year_reward' && m.id === 'collect-pebbles'), 5000, 'paid without handIn');
    assert.deepEqual(log, []);
    assert.equal(bag.get(c.id), 3);
  } finally {
    await c.close();
    await ctx.stop();
  }
});

test('STORY: an errand counts at its giver only after the server recorded the arrival at its place; the arrival pays nothing', async () => {
  const ctx = await startTestServer({ env: { STORY_ENABLED: '1' } });
  const c = await connectClient(ctx.srv.url);
  try {
    c.send({ t: 'year_hello' });
    await c.waitFor(() => c.lastState, 5000, 'year_state');
    const holderId = ctx.year.holderOf(c.id).holderId;
    const has = (k) => ctx.year.store.hasDeed(holderId, k);
    const clara = ctx.year.campus.npcs.get('morrill-tour-guide');
    const argenta = ctx.year.campus.placeByName.get('argenta hall');
    // at Clara (Morrill Hall) with no arrival on record: refused as before, nothing recorded
    await moveAndWalk(c, ctx.hub, clara.x, clara.z, (ms) => ctx.advance(ms));
    c.clear();
    c.send({ t: 'year_quest', id: 'first-meal', handIn: true });
    await c.waitFor(() => c.find((m) => m.t === 'year_err' && m.code === 'not_at_place' && m.id === 'first-meal'), 5000, 'hand-in before the arrival');
    // an arrival sent away from the place is refused, with its step
    ctx.advance(2500);
    c.clear();
    c.send({ t: 'year_arrive', id: 'first-meal' });
    const away = await c.waitFor(() => c.find((m) => m.t === 'year_err' && m.id === 'first-meal'), 5000, 'arrive away');
    assert.equal(away.code, 'not_at_place');
    assert.equal(away.step, 'arrive');
    assert.equal(has('a:first-meal'), false);
    // only quests with a place have an arrival
    ctx.advance(2500);
    c.clear();
    c.send({ t: 'year_arrive', id: 'collect-pebbles' });
    const notPlace = await c.waitFor(() => c.find((m) => m.t === 'year_err' && m.step === 'arrive'), 5000, 'arrive for a collect');
    assert.equal(notPlace.code, 'unknown_quest');
    // walked to Argenta Hall: recorded, XP unchanged, not a quest in the state
    ctx.advance(2500);
    await moveAndWalk(c, ctx.hub, argenta.x, argenta.z, (ms) => ctx.advance(ms));
    c.clear();
    const xpBefore = ctx.year.store.stateOf(holderId).totalXp; // walking pays its own flow XP
    c.send({ t: 'year_arrive', id: 'first-meal' });
    const ok = await c.waitFor(() => c.find((m) => m.t === 'year_arrive_ok' && m.id === 'first-meal'), 5000, 'arrive ok');
    assert.equal(ok.done, false);
    assert.equal(has('a:first-meal'), true);
    const mid = ctx.year.store.stateOf(holderId);
    assert.equal(mid.totalXp, xpBefore, 'the arrival pays nothing');
    assert.equal(mid.questsDone.includes('first-meal'), false);
    // the same arrival again: answered, still nothing paid
    ctx.advance(2500);
    c.clear();
    c.send({ t: 'year_arrive', id: 'first-meal' });
    await c.waitFor(() => c.find((m) => m.t === 'year_arrive_ok' && m.id === 'first-meal'), 5000, 'arrive again');
    // back at Clara: the hand-in is paid once
    ctx.advance(2500);
    await moveAndWalk(c, ctx.hub, clara.x, clara.z, (ms) => ctx.advance(ms));
    c.clear();
    c.send({ t: 'year_quest', id: 'first-meal', handIn: true });
    const rew = await c.waitFor(() => c.find((m) => m.t === 'year_reward' && m.id === 'first-meal'), 5000, 'hand-in paid');
    assert.equal(rew.xp, QUEST_REWARDS['first-meal'].xp);
    await c.waitFor(() => c.lastState.questsDone.includes('first-meal'), 5000, 'in questsDone');
    assert.equal(ctx.year.store.hasDeed(holderId, 'q:first-meal'), true);
    // a later hand-in is answered as done, and pays nothing
    ctx.advance(2500);
    c.clear();
    c.send({ t: 'year_quest', id: 'first-meal', handIn: true });
    await c.waitFor(() => c.find((m) => m.t === 'year_quest_done' && m.id === 'first-meal'), 5000, 'already done');
    assert.equal(c.find((m) => m.t === 'year_reward'), undefined);
    // and its arrival says done
    ctx.advance(2500);
    c.clear();
    c.send({ t: 'year_arrive', id: 'first-meal' });
    const after = await c.waitFor(() => c.find((m) => m.t === 'year_arrive_ok' && m.id === 'first-meal'), 5000, 'arrive after done');
    assert.equal(after.done, true);
    // a place claim that is not a hand-in (a page without the story, finishing the errand on its own position, which the
    // server's can lag behind): kept as a walk deed far from the place, as with STORY off (#365), never paid here
    ctx.advance(2500);
    c.clear();
    c.send({ t: 'year_quest', id: 'the-joe' });
    const kept = await c.waitFor(() => c.find((m) => m.t === 'year_err' && m.id === 'the-joe'), 5000, 'the-joe kept');
    assert.equal(kept.code, 'must_walk_to_quest');
    assert.equal(kept.pending, true);
    assert.equal(has('w:the-joe'), true);
    assert.equal(has('q:the-joe'), false);
    // the same claim as a hand-in with no arrival on record: refused (the page asks for the place again)
    ctx.advance(2500);
    c.clear();
    c.send({ t: 'year_quest', id: 'library', handIn: true });
    const lib = await c.waitFor(() => c.find((m) => m.t === 'year_err' && m.id === 'library'), 5000, 'library hand-in');
    assert.equal(lib.code, 'not_at_place');
    assert.equal(has('w:library'), false);
  } finally {
    await c.close();
    await ctx.stop();
  }
});

test('STORY: the six story quests count beside their character, XP only and once; with STORY off they do not exist here', async () => {
  const ctx = await startTestServer({ env: { STORY_ENABLED: '1' } });
  const c = await connectClient(ctx.srv.url);
  try {
    c.send({ t: 'year_hello' });
    await c.waitFor(() => c.lastState, 5000, 'year_state');
    // a declared student (520 XP of story crosses Level 5: an undeclared one would have them held for the major)
    const holderId = ctx.year.holderOf(c.id).holderId;
    assert.equal(ctx.year.store.declareDepartment(holderId, 'english', 1, ctx.clock).ok, true);
    const ids = ['story-fireside', 'story-stairs', 'story-ducks', 'story-firsttour', 'story-trail', 'story-box'];
    let xp = 0;
    for (const id of ids) {
      const q = QUEST_REWARDS[id];
      assert.equal(q.kind, 'npc');
      assert.equal(q.credits, 0);
      const n = ctx.year.campus.npcs.get(q.npc);
      assert.ok(n, `${id}: ${q.npc} is a character the server knows`);
      // 40 m away from the character: refused
      ctx.advance(2500);
      await moveAndWalk(c, ctx.hub, n.x + 40, n.z, (ms) => ctx.advance(ms));
      c.clear();
      c.send({ t: 'year_quest', id, handIn: true });
      const far = await c.waitFor(() => c.find((m) => m.t === 'year_err' && m.id === id), 5000, `${id} far`);
      assert.equal(far.code, 'not_near_giver');
      // beside the character: paid
      ctx.advance(2500);
      await moveAndWalk(c, ctx.hub, n.x + 2, n.z, (ms) => ctx.advance(ms));
      c.clear();
      c.send({ t: 'year_quest', id, handIn: true });
      const rew = await c.waitFor(() => c.find((m) => m.t === 'year_reward' && m.id === id), 5000, `${id} paid`);
      assert.equal(rew.xp, q.xp);
      assert.equal(rew.credits, 0);
      xp += q.xp;
    }
    assert.equal(xp, 520);
    await c.waitFor(() => ids.every((id) => c.lastState.questsDone.includes(id)), 5000, 'all six in questsDone');
    assert.equal(c.lastState.credits, 0);
  } finally {
    await c.close();
    await ctx.stop();
  }
  const off = await startTestServer();
  const d = await connectClient(off.srv.url);
  try {
    d.send({ t: 'year_hello' });
    await d.waitFor(() => d.lastState, 5000, 'year_state');
    const n = off.year.campus.npcs.get('jcsu-barista');
    await moveAndWalk(d, off.hub, n.x, n.z, (ms) => off.advance(ms));
    d.clear();
    d.send({ t: 'year_quest', id: 'story-fireside', handIn: true });
    const unk = await d.waitFor(() => d.find((m) => m.t === 'year_err' && m.code === 'unknown_quest'), 5000, 'unknown with STORY off');
    assert.equal(unk.id, 'story-fireside', 'with its id: the page tells which claim the server does not know');
    off.advance(2500);
    d.clear();
    d.send({ t: 'year_arrive', id: 'the-joe' });
    const a = await d.waitFor(() => d.find((m) => m.t === 'year_err' && m.step === 'arrive'), 5000, 'no arrivals with STORY off');
    assert.equal(a.code, 'unknown_quest');
    // a claim of a quest already done answers nothing new with STORY off (as before)
    off.advance(2500);
    const sam = off.year.campus.placeByName.get('joe crowley student union');
    await moveAndWalk(d, off.hub, sam.x, sam.z, (ms) => off.advance(ms));
    d.send({ t: 'year_quest', id: 'the-joe' });
    await d.waitFor(() => d.lastState.questsDone.includes('the-joe'), 5000, 'the-joe');
    off.advance(2500);
    d.clear();
    d.send({ t: 'year_quest', id: 'the-joe' });
    await sleep(80);
    assert.equal(d.find((m) => m.t === 'year_quest_done'), undefined);
  } finally {
    await d.close();
    await off.stop();
  }
});

test('STORY: course fieldwork handed in to its giver completes the linked course (keck for Earth Sciences Foundations)', async () => {
  const ctx = await startTestServer({ env: { STORY_ENABLED: '1' } });
  const c = await connectClient(ctx.srv.url);
  try {
    c.send({ t: 'year_hello' });
    await c.waitFor(() => c.lastState, 5000, 'year_state');
    const holderId = ctx.year.holderOf(c.id).holderId;
    const course = COURSES.find((x) => x.id === 'geology-1');
    assert.equal(course.questId, 'keck');
    for (let s = 0; s < course.sessionsRequired; s++) {
      const r = ctx.year.store.recordCourseSession(holderId, course.id, 0, ctx.clock + (s + 1) * 86_400_000);
      assert.equal(r.ok, true, `session ${s + 1}`);
    }
    assert.equal(ctx.year.store.stateOf(holderId).coursesCompleted.includes('geology-1'), false, 'waits for its fieldwork');
    const mines = ctx.year.campus.placeByName.get('mackay mines');
    await moveAndWalk(c, ctx.hub, mines.x, mines.z, (ms) => ctx.advance(ms));
    c.send({ t: 'year_arrive', id: 'keck' });
    await c.waitFor(() => c.find((m) => m.t === 'year_arrive_ok' && m.id === 'keck'), 5000, 'arrived at Mackay Mines');
    const devon = ctx.year.campus.npcs.get('mackay-geology-student');
    ctx.advance(2500);
    await moveAndWalk(c, ctx.hub, devon.x, devon.z, (ms) => ctx.advance(ms));
    c.clear();
    c.send({ t: 'year_quest', id: 'keck', handIn: true });
    await c.waitFor(() => c.find((m) => m.t === 'year_reward' && m.id === 'keck'), 5000, 'keck paid at Devon');
    const done = await c.waitFor(() => c.find((m) => m.t === 'year_course' && m.courseId === 'geology-1'), 5000, 'course completed');
    assert.equal(done.credits, COURSE_CREDITS);
    assert.ok(ctx.year.store.stateOf(holderId).coursesCompleted.includes('geology-1'));
  } finally {
    await c.close();
    await ctx.stop();
  }
});

// ---- The Quad market (shared/quad-hub.js): nine characters also stand on the square; a talk counts at either place ----
const HUB_GIVERS = ['mackay-geology-student', 'lake-groundskeeper', 'psac-peer-tutor', 'kc-librarian', 'jcsu-barista',
  'wiegand-fitness-instructor', 'lawlor-ticket-taker', 'planetarium-volunteer', 'stadium-coach'];

test('QUAD MARKET: the first talk with each moved character is paid on the square and at the campus place, and refused 40 m from both', async () => {
  const ctx = await startTestServer();
  const a = await connectClient(ctx.srv.url);
  const b = await connectClient(ctx.srv.url);
  try {
    assert.equal(ctx.year.campus.hasHub, true, 'the real map has the lawn outline');
    for (const c of [a, b]) { c.send({ t: 'year_hello' }); await c.waitFor(() => c.lastState, 5000, 'year_state'); }
    // declared students: walking the whole campus crosses Level 5, where an undeclared one is held for the major
    const deeds = (c) => {
      const h = ctx.year.holderOf(c.id).holderId;
      assert.equal(ctx.year.store.declareDepartment(h, 'english', 1, ctx.clock).ok, true);
      return (k) => ctx.year.store.hasDeed(h, k);
    };
    const hasA = deeds(a), hasB = deeds(b);
    for (const id of HUB_GIVERS) {
      const n = ctx.year.campus.npcs.get(id);
      assert.ok(n.hub && Number.isFinite(n.hub.x) && Number.isFinite(n.hub.z), `${id} has a place on the square`);
      assert.deepEqual(ctx.year.campus.hubSpot(id), n.hub);
      assert.ok(Math.hypot(n.hub.x - n.x, n.hub.z - n.z) > 60, `${id}: the two places are far apart, so each is tested alone`);
      // 40 m from the square place (and further from the campus place): refused, nothing recorded
      ctx.advance(2500);
      await moveAndWalk(a, ctx.hub, n.hub.x + 40, n.hub.z, (ms) => ctx.advance(ms));
      a.clear();
      a.send({ t: 'year_talk', npcId: id });
      const far = await a.waitFor(() => a.find((m) => m.t === 'year_err' && m.npcId === id), 5000, `${id} far`);
      assert.equal(far.code, 'not_near_npc');
      assert.equal(hasA('n:' + id), false);
      // on the square, 2 m from where the character stands: paid
      ctx.advance(2500);
      await moveAndWalk(a, ctx.hub, n.hub.x + 2, n.hub.z, (ms) => ctx.advance(ms));
      const xp0 = a.lastState.totalXp;
      a.clear();
      a.send({ t: 'year_talk', npcId: id });
      await until(() => hasA('n:' + id), 5000, `${id} paid on the square`);
      await until(() => a.lastState.totalXp >= xp0 + SERVER_XP_RULES.npc, 5000, `${id} XP on the square`);
      // another player at the campus place (a page opened before the market was released): paid as before
      ctx.advance(2500);
      await moveAndWalk(b, ctx.hub, n.x + 2, n.z, (ms) => ctx.advance(ms));
      b.clear();
      b.send({ t: 'year_talk', npcId: id });
      await until(() => hasB('n:' + id) || b.find((m) => m.t === 'year_err'), 5000, `${id} answered at the campus place`);
      assert.equal(hasB('n:' + id), true, `${id} at the campus place: ${JSON.stringify(b.find((m) => m.t === 'year_err'))} state ${JSON.stringify(b.lastState?.discovered)}`);
    }
    assert.equal(a.lastState.discovered.npcs, 9);
    // the tour guide did not move: at the tree she is refused, at Morrill Hall she is paid
    const clara = ctx.year.campus.npcs.get('morrill-tour-guide');
    assert.equal(clara.hub, undefined);
    assert.equal(ctx.year.campus.hubSpot('morrill-tour-guide'), null);
    const coach = ctx.year.campus.npcs.get('stadium-coach'); // he stands at the tree
    ctx.advance(2500);
    await moveAndWalk(a, ctx.hub, coach.hub.x, coach.hub.z, (ms) => ctx.advance(ms));
    assert.ok(Math.hypot(coach.hub.x - clara.x, coach.hub.z - clara.z) > 12);
    a.clear();
    a.send({ t: 'year_talk', npcId: 'morrill-tour-guide' });
    const no = await a.waitFor(() => a.find((m) => m.t === 'year_err' && m.npcId === 'morrill-tour-guide'), 5000, 'the tour guide at the tree');
    assert.equal(no.code, 'not_near_npc');
    ctx.advance(2500);
    await moveAndWalk(a, ctx.hub, clara.x + 2, clara.z, (ms) => ctx.advance(ms));
    a.clear();
    a.send({ t: 'year_talk', npcId: 'morrill-tour-guide' });
    await until(() => hasA('n:morrill-tour-guide'), 5000, 'the tour guide at Morrill Hall');
    // a character of the market itself is not one the server knows: no deed, the usual answer
    ctx.advance(2500);
    a.clear();
    a.send({ t: 'year_talk', npcId: 'hub-market' });
    const unk = await a.waitFor(() => a.find((m) => m.t === 'year_err'), 5000, 'a market character');
    assert.equal(unk.code, 'unknown_npc');
    assert.equal(hasA('n:hub-market'), false);
  } finally {
    await a.close();
    await b.close();
    await ctx.stop();
  }
});

test('QUAD MARKET: a story talk quest is paid beside its character on the square, and refused away from both places', async () => {
  const ctx = await startTestServer({ env: { STORY_ENABLED: '1' } });
  const c = await connectClient(ctx.srv.url);
  try {
    c.send({ t: 'year_hello' });
    await c.waitFor(() => c.lastState, 5000, 'year_state');
    const holderId = ctx.year.holderOf(c.id).holderId;
    assert.equal(ctx.year.store.declareDepartment(holderId, 'english', 1, ctx.clock).ok, true);
    const moved = Object.values(QUEST_REWARDS).filter((q) => q.kind === 'npc' && HUB_GIVERS.includes(q.npc));
    assert.ok(moved.length >= 4, 'story talk quests of moved characters exist');
    for (const q of moved) {
      const n = ctx.year.campus.npcs.get(q.npc);
      ctx.advance(2500);
      await moveAndWalk(c, ctx.hub, n.hub.x + 40, n.hub.z, (ms) => ctx.advance(ms));
      c.clear();
      c.send({ t: 'year_quest', id: q.id, handIn: true });
      const far = await c.waitFor(() => c.find((m) => m.t === 'year_err' && m.id === q.id), 5000, `${q.id} far`);
      assert.equal(far.code, 'not_near_giver');
      ctx.advance(2500);
      await moveAndWalk(c, ctx.hub, n.hub.x + 3, n.hub.z, (ms) => ctx.advance(ms));
      c.clear();
      c.send({ t: 'year_quest', id: q.id, handIn: true });
      const rew = await c.waitFor(() => c.find((m) => m.t === 'year_reward' && m.id === q.id), 5000, `${q.id} paid on the square`);
      assert.equal(rew.xp, q.xp);
    }
    // the tour guide's story quest is still hers alone: refused on the square
    const hers = Object.values(QUEST_REWARDS).find((q) => q.kind === 'npc' && q.npc === 'morrill-tour-guide');
    assert.ok(hers);
    ctx.advance(2500);
    c.clear();
    c.send({ t: 'year_quest', id: hers.id, handIn: true });
    const no = await c.waitFor(() => c.find((m) => m.t === 'year_err' && m.id === hers.id), 5000, 'the tour guide quest on the square');
    assert.equal(no.code, 'not_near_giver');
  } finally {
    await c.close();
    await ctx.stop();
  }
});

test('QUAD MARKET: a map without the lawn outline has no square; the campus places work as before', async () => {
  const w = JSON.parse(readFileSync(new URL('../../public/data/world.json', import.meta.url), 'utf8'));
  w.areas = (w.areas || []).filter((x) => x.id !== 'w354410223');
  const campus = loadYearCampus(w);
  assert.equal(campus.hasHub, false);
  assert.equal(campus.hubSpot('jcsu-barista'), null);
  const sam = campus.resolveNpc('jcsu-barista'), real = loadYearCampus().resolveNpc('jcsu-barista');
  assert.equal(sam.hub, undefined);
  assert.deepEqual([sam.x, sam.z], [real.x, real.z], 'the campus place does not depend on the square');
  assert.equal(campus.isNearNpc('jcsu-barista', sam.x + 3, sam.z, 12), true);
  assert.equal(campus.isNearNpc('jcsu-barista', real.hub.x, real.hub.z, 12), false);
  // the server starts on such a map and says so once in its log
  const ctx = await startTestServer({ campus });
  try {
    assert.equal(ctx.year.campus.hasHub, false);
    assert.equal(ctx.year.campus.hubSpot('psac-academic-advisor'), null);
  } finally {
    await ctx.stop();
  }
});
