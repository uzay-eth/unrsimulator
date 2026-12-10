// Tests for the anonymous first-session funnel (server/stats/funnel.js, FUNNEL_STATS=1; docs/designs/first-session-funnel.md):
// - FUNNEL_STATS=0 (default): /health, welcome, features and the hello-first rule exactly as before; no funnel rows
// - the pre-hello load probe path in server/core/hub.js (phase 'funnel', max 4 frames, 60 s, never a player)
// - live funnel_cfg / handoff / ack, clean handoff close (no false failure), abnormal close (ws_disconnect_before_ready)
// - server-verified milestones (first_move from accepted states, class, chat, sign-up, UNR, errand, play time)
// - anti-spam: strict payloads, server-only spoofs, unknown ids, rate limit, per-visitor daily caps, cross-IP sid
// - reload continuity, exit grace, Reno-midnight cohort freeze, owner/admin exclusion with full retraction (sticky)
// - next-day returns (account, guest, pure visitor) deduplicated
// - store: migration v2, additive deltas clamped at 0, 400-day pruning on every table, v1 read-only CLI
// - PII proof: every column of every table, and a byte scan of the database files
// - a 50-visitor simulated run verified through `stats funnel` (table and --json)
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import WebSocket from 'ws';
import { startServer, client, until, sleep } from '../core/testkit.js';
import { run as runCli } from '../admin/cli.js';
import { attachStats } from './index.js';
import { openStatsStore } from './store.js';
import { EXIT_GRACE_MS, createFunnel, funnelNotice, isFunnelEnabled, parseExcludePids } from './funnel.js';
import { renoDayStartOf, dayAfter, dayBefore } from './time.js';
import { FUNNEL_MILESTONES, bucketLoadMs } from '../../shared/funnel.js';

const DAY = '2026-12-08';
const T0 = renoDayStartOf(DAY) + 10 * 3_600_000; // 10:00 Reno
const OWNER = 'OwnerPid0001';

function tempDir(t, prefix = 'funnel-test-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

let sidSeq = 0;
const newSid = () => (0x10000000 + ++sidSeq).toString(16).padStart(24, 'a');

class MockWs extends EventEmitter {
  constructor() { super(); this.readyState = 1; }
}

/** A mock hub with a controllable clock, enough of the hub surface for attachStats + the funnel. */
function mockHub(startMs = T0) {
  let clock = startMs;
  const joinHooks = [], leaveHooks = [], stateHooks = [], chatHooks = [], yearHooks = [];
  const conns = new Map(), bots = new Map();
  let nextId = 1;
  const perks = new Set();
  const hub = {
    conns, bots, stats: {}, funnel: null,
    now: () => clock,
    setNow(ms) { clock = ms; },
    advance(ms) { clock += ms; },
    isAmbient: (x) => bots.has(typeof x === 'object' && x ? x.id : x),
    onJoin: (fn) => { joinHooks.push(fn); return () => joinHooks.splice(joinHooks.indexOf(fn), 1); },
    onLeave: (fn) => { leaveHooks.push(fn); return () => leaveHooks.splice(leaveHooks.indexOf(fn), 1); },
    onState: (fn) => { stateHooks.push(fn); return () => stateHooks.splice(stateHooks.indexOf(fn), 1); },
    log: () => {},
    send(conn, obj) { conn.sent.push(obj); return true; },
    snow: { hasPerk: (pid) => perks.has(pid) },
    perks,
    chat: {
      onEvent: (fn) => { chatHooks.push(fn); return () => chatHooks.splice(chatHooks.indexOf(fn), 1); },
      emit: (ev, data) => { for (const fn of [...chatHooks]) fn(ev, data); },
    },
    year: {
      onEvent: (fn) => { yearHooks.push(fn); return () => yearHooks.splice(yearHooks.indexOf(fn), 1); },
      emit: (ev, data) => { for (const fn of [...yearHooks]) fn(ev, data); },
    },
    /** A pre-hello load probe socket. */
    probe(ip) {
      return { id: 0, ip, capKey: ip, ownerNonce: `p${nextId++}`, phase: 'funnel', closeReason: null, closed: false, closing: false, sent: [] };
    },
    preSend(conn, frame) { hub.funnel.handlePreHello(conn, frame, clock); },
    preClose(conn, code = 1000) { conn.closeReason = `peer_${code}`; conn.closed = true; conn.closing = true; hub.funnel?.onPreHelloClose(conn); },
    /** A welcomed real player (optionally already signed in at hello). */
    join({ ip = '203.0.113.10', pid = null, created = 0, admin = false } = {}) {
      const id = nextId++;
      const ws = new MockWs();
      const conn = {
        id, ip, capKey: ip, ownerNonce: `n${id}`, ws, phase: 'live', sent: [], hubGot: [], closing: false, closed: false,
        account: pid ? { id: pid, pid, ...(admin ? { role: 'admin' } : {}) } : null, meta: {}, buckets: null,
      };
      conn.onMsg = (data) => conn.hubGot.push(JSON.parse(String(data)));
      ws.on('message', conn.onMsg);
      if (pid) hub.chat.emit('auth', { conn, pid, unr: false, created });
      conns.set(id, conn);
      for (const fn of [...joinHooks]) fn(conn);
      return conn;
    },
    liveSend(conn, frame) { conn.ws.emit('message', Buffer.from(JSON.stringify(frame)), false); },
    leave(conn, reason = 'peer_1001') {
      conn.closeReason = reason; conn.closing = true; conn.closed = true;
      conns.delete(conn.id);
      for (const fn of [...leaveHooks]) fn(conn);
    },
    state(conn, x, z, { first = false, teleported = false } = {}) {
      for (const fn of [...stateHooks]) fn(conn, { x, y: 0, z, teleported }, first, clock);
    },
    signIn(conn, pid, created) {
      conn.account = { id: pid, pid };
      hub.chat.emit('auth', { conn, pid, unr: false, created });
    },
    signOut(conn) { conn.account = null; hub.chat.emit('sign_out', { conn }); },
    addBot() { const id = 50_000 + nextId++; const b = { id, name: `b${id}`, phase: 'live', sent: [] }; bots.set(id, b); for (const fn of [...joinHooks]) fn(b); return b; },
  };
  return hub;
}

function attach(t, hub, dir, funnelOpts = {}, env = {}) {
  const stats = attachStats(hub, { DATA_DIR: dir, STATS_ENABLED: '1', ...env }, {
    force: true, flushIntervalMs: 0, latestIntervalMs: 0, latestFile: null, dbFile: join(dir, 'stats.sqlite'),
    funnel: { sweepMs: 0, ...funnelOpts },
  });
  t.after(() => stats.close());
  return stats;
}

/** Sum of a funnel table on a day (all devices), keyed by milestone/bucket/reason. */
function readTable(dir, table, day = null) {
  const db = new DatabaseSync(join(dir, 'stats.sqlite'), { readOnly: true });
  try {
    const col = table === 'stats_funnel_load' ? 'bucket' : table === 'stats_funnel_fail' ? 'reason' : 'milestone';
    const rows = db.prepare(`SELECT day, device, ${col} AS k, count FROM ${table}`).all();
    const out = {};
    for (const r of rows) if (!day || r.day === day) out[r.k] = (out[r.k] || 0) + Number(r.count);
    return out;
  } finally { db.close(); }
}
const daily = (dir, day) => readTable(dir, 'stats_funnel_daily', day);
const exits = (dir, day) => readTable(dir, 'stats_funnel_exit', day);

/** A new visitor through the probe, then the game socket: returns {probe, conn, sid}. */
function newVisitor(hub, { ip = '198.51.100.7', device = 'desktop', loadMs = 2500, pid = null } = {}) {
  const sid = newSid();
  const probe = hub.probe(ip);
  hub.preSend(probe, { t: 'funnel_open', sid, device, isNew: true });
  const conn = hub.join({ ip, pid });
  hub.liveSend(conn, { t: 'funnel_handoff', sid, device, isNew: false, resuming: true, loadMs });
  hub.preClose(probe, 1000);
  return { probe, conn, sid };
}

// ---------------------------------------------------------------------------------------------------------------------

test('switch: FUNNEL_STATS needs STATS_ENABLED; notice; exclusion parsing', () => {
  assert.equal(isFunnelEnabled({}), false);
  assert.equal(isFunnelEnabled({ FUNNEL_STATS: '1' }), false);
  assert.equal(isFunnelEnabled({ STATS_ENABLED: '1' }), false);
  assert.equal(isFunnelEnabled({ STATS_ENABLED: '1', FUNNEL_STATS: '1' }), true);
  assert.match(funnelNotice({ FUNNEL_STATS: '1' }), /needs STATS_ENABLED=1/);
  assert.equal(funnelNotice({ FUNNEL_STATS: '1', STATS_ENABLED: '1' }), null);
  assert.equal(funnelNotice({}), null);
  const e = parseExcludePids({ STATS_EXCLUDE_PIDS: 'aaaaaaaaaaaa, bbbbbbbbbbbb,bad pid', OWNER_PID: 'cccccccccccc' });
  assert.deepEqual([...e.pids].sort(), ['aaaaaaaaaaaa', 'bbbbbbbbbbbb', 'cccccccccccc']);
  assert.equal(e.perkFallback, true);
  const none = parseExcludePids({ STATS_EXCLUDE_PIDS: 'none', OWNER_PID: 'cccccccccccc' });
  assert.equal(none.pids.size, 0);
  assert.equal(none.perkFallback, false);
});

test('FUNNEL_STATS=0: /health, welcome and features unchanged; a pre-hello funnel frame is a missing hello; no funnel rows', async (t) => {
  const dir = tempDir(t);
  const srv = await startServer(t);
  const stats = attachStats(srv.hub, { DATA_DIR: dir, STATS_ENABLED: '1' }, { flushIntervalMs: 0, latestIntervalMs: 0, latestFile: null });
  t.after(() => stats.close());
  assert.equal(stats.funnel, null);
  assert.equal(srv.hub.funnel, null);
  const h = await (await fetch(`http://127.0.0.1:${srv.port}/health`)).json();
  assert.deepEqual(Object.keys(h).sort(), ['chat', 'ok', 'players', 'pm', 'protocol', 'stream', 'uptimeS', 'version']);
  assert.equal('funnel' in h, false);
  const c = client(srv);
  const w = await c.welcome;
  assert.deepEqual(w.features, { chat: false, pm: false, stream: false, auth: false });
  await sleep(50);
  assert.equal(c.frames.some((f) => f.t === 'funnel_cfg'), false);
  c.close();
  // hello-first rule: a funnel_open first frame closes 1008 exactly like any other non-hello frame
  const p = client(srv, { hello: false });
  await p.open;
  p.send({ t: 'funnel_open', sid: newSid(), device: 'desktop', isNew: true });
  assert.equal(await p.closedP, 1008);
  assert.ok(p.frames.some((f) => f.t === 'err' && f.code === 'hello'));
  stats.flush();
  const db = new DatabaseSync(join(dir, 'stats.sqlite'), { readOnly: true });
  t.after(() => db.close());
  for (const tbl of ['stats_funnel_daily', 'stats_funnel_exit', 'stats_funnel_load', 'stats_funnel_fail']) {
    assert.equal(Number(db.prepare(`SELECT COUNT(*) AS n FROM ${tbl}`).get().n), 0, tbl);
  }
});

test('hub pre-hello probe path: funnel phase, never a player, 4-frame cap, violation on other frames, 60 s timeout', async (t) => {
  const dir = tempDir(t);
  const srv = await startServer(t, {}, { timing: { helloTimeoutMs: 150, funnelTimeoutMs: 600, sweepMs: 40, closeGraceMs: 100 } });
  const stats = attachStats(srv.hub, { DATA_DIR: dir, STATS_ENABLED: '1', FUNNEL_STATS: '1' }, {
    flushIntervalMs: 0, latestIntervalMs: 0, latestFile: null, funnel: { sweepMs: 0 },
  });
  t.after(() => stats.close());
  assert.ok(srv.hub.funnel);
  const h = await (await fetch(`http://127.0.0.1:${srv.port}/health`)).json();
  assert.equal(h.funnel, true);

  // a player who is watching sees no join for a probe
  const watcher = client(srv);
  await watcher.welcome;
  const cfg = await watcher.type('funnel_cfg');
  assert.deepEqual(cfg, { t: 'funnel_cfg', on: true });

  const sid = newSid();
  const p = client(srv, { hello: false });
  await p.open;
  p.send({ t: 'funnel_open', sid, device: 'phone', isNew: true });
  await until(() => [...srv.hub.sockets].some((c) => c.phase === 'funnel'), 'funnel phase');
  assert.equal(srv.hub.conns.size, 1); // the watcher only
  await sleep(300); // past helloTimeoutMs: a probe is exempt
  assert.equal(p.closed, null);
  assert.equal(stats.funnel.activeSessions, 1);
  // timeout: closed cleanly (1000) after funnelTimeoutMs, never counted as a failure
  assert.equal(await p.closedP, 1000);
  assert.equal(watcher.frames.filter((f) => f.t === 'join').length, 0);

  // 4 frames at most; the 5th closes 1008
  const q = client(srv, { hello: false });
  await q.open;
  for (let i = 0; i < 5; i++) q.send({ t: 'funnel_open', sid, device: 'phone', isNew: false, resuming: true });
  assert.equal(await q.closedP, 1008);

  // any other frame on a probe closes 1008
  const r = client(srv, { hello: false });
  await r.open;
  r.send({ t: 'funnel_open', sid, device: 'phone', isNew: false, resuming: true });
  await sleep(30);
  r.send({ t: 'hello', v: 1, look: {} });
  assert.equal(await r.closedP, 1008);

  stats.flush();
  assert.equal(daily(dir).page_open, 1);
  assert.deepEqual(readTable(dir, 'stats_funnel_fail'), {}); // timeouts and violations are not failures
  watcher.close();
});

test('live path over real sockets: cfg, handoff ack, clean handoff close is no failure, abnormal close is; first_move from accepted states', async (t) => {
  const dir = tempDir(t);
  const srv = await startServer(t, {}, { timing: { closeGraceMs: 100 } });
  const stats = attachStats(srv.hub, { DATA_DIR: dir, STATS_ENABLED: '1', FUNNEL_STATS: '1' }, {
    flushIntervalMs: 0, latestIntervalMs: 0, latestFile: null, funnel: { sweepMs: 0, exitGraceMs: 0 },
  });
  t.after(() => stats.close());

  // A: probe, game socket, handoff, probe closed 1000 by the client
  const sidA = newSid();
  const pA = client(srv, { hello: false });
  await pA.open;
  pA.send({ t: 'funnel_open', sid: sidA, device: 'desktop', isNew: true });
  const a = client(srv);
  const wA = await a.welcome;
  assert.deepEqual(wA.features, { chat: false, pm: false, stream: false, auth: false }); // features never carry the funnel
  await a.type('funnel_cfg');
  a.send({ t: 'funnel_handoff', sid: sidA, device: 'desktop', isNew: false, resuming: true, loadMs: 4200 });
  await a.type('funnel_ack');
  pA.ws.close(1000);
  await pA.closedP;
  a.send({ t: 's', p: [140, 0, 507, 0, 0, 4], seq: 1 });
  await sleep(120);
  a.send({ t: 's', p: [140.5, 0, 507.5, 0, 1, 4], seq: 2 }); // < 1.5 m
  await sleep(120);
  a.send({ t: 's', p: [141.6, 0, 508, 0, 3, 4], seq: 3 });  // >= 1.5 m from the first accepted position
  a.send({ t: 'funnel_ev', m: 'onb_welcome' });
  await until(() => stats.funnel.stats.frames >= 3, 'frames');
  await sleep(50);

  // B: probe dropped abnormally before the campus loaded (the server sees 1006)
  const sidB = newSid();
  const pB = client(srv, { hello: false });
  await pB.open;
  pB.send({ t: 'funnel_open', sid: sidB, device: 'phone', isNew: true });
  await until(() => stats.funnel.activeSessions === 2, 'B open');
  pB.ws.terminate();
  await until(() => [...srv.hub.sockets].every((c) => c.phase !== 'funnel'), 'B gone');
  await sleep(50);

  a.close();
  await until(() => srv.hub.conns.size === 0, 'a gone');
  stats.funnel.sweep(Date.now() + 10);
  stats.flush();
  const d = daily(dir);
  assert.equal(d.page_open, 2);
  assert.equal(d.world_ready, 1);
  assert.equal(d.first_move, 1);
  assert.equal(d.onb_welcome, 1);
  assert.deepEqual(readTable(dir, 'stats_funnel_load'), { '3s_6s': 1 });
  assert.deepEqual(readTable(dir, 'stats_funnel_fail'), { ws_disconnect_before_ready: 1 });
  const ex = exits(dir);
  assert.equal(ex.page_open, 1);   // B
  assert.equal(ex.onb_welcome, 1); // A: the last milestone it reached
});

test('anti-spam: strict payloads, unknown and server-only ids, rate limit, daily caps, cross-IP sid', (t) => {
  const dir = tempDir(t);
  const hub = mockHub();
  const stats = attach(t, hub, dir, { maxSessionsPerVisitorPerDay: 8, maxFailsPerReasonPerDay: 4 });
  const f = stats.funnel;
  const { conn, sid } = newVisitor(hub, { ip: '192.0.2.1' });
  const inv0 = f.stats.invalid;
  hub.liveSend(conn, { t: 'funnel_ev', m: 'first_move' });       // server-only
  hub.liveSend(conn, { t: 'funnel_ev', m: 'play_20m' });         // server-only
  hub.liveSend(conn, { t: 'funnel_ev', m: 'returned_next_day' }); // not a client event
  hub.liveSend(conn, { t: 'funnel_ev', m: 'page_open' });
  hub.liveSend(conn, { t: 'funnel_ev', m: 'tut:fly-to-moon' });  // unknown
  hub.liveSend(conn, { t: 'funnel_ev', m: 'onb_welcome', extra: 1 }); // extra key
  hub.liveSend(conn, { t: 'funnel_ev', m: 'onb_step1', loadMs: 5 }); // loadMs only on world_ready
  hub.liveSend(conn, { t: 'funnel_handoff', sid, device: 'desktop', isNew: true }); // a second handoff
  hub.liveSend(conn, { t: 'funnel_bogus' });
  assert.equal(f.stats.invalid - inv0, 9);
  assert.equal(conn.hubGot.length, 0); // funnel_* frames never reach the hub

  // rate limit: 4/s, burst 12 (the handoff already took one token)
  hub.advance(10_000);
  const r0 = f.stats.rate;
  for (let i = 0; i < 20; i++) hub.liveSend(conn, { t: 'funnel_ev', m: 'onb_welcome' });
  assert.equal(f.stats.rate - r0, 8);

  // per-visitor daily cap: 8 new first sessions from one address
  for (let i = 0; i < 10; i++) { const p = hub.probe('192.0.2.50'); hub.preSend(p, { t: 'funnel_open', sid: newSid(), device: 'phone', isNew: true }); }
  // failures: at most 4 per reason per visitor per day
  for (let i = 0; i < 6; i++) { const p = hub.probe('192.0.2.60'); hub.preSend(p, { t: 'funnel_fail', sid: newSid(), device: 'phone', reason: 'asset_error', isNew: true }); }
  // invalid pre-hello payloads
  const bad = hub.probe('192.0.2.70');
  hub.preSend(bad, { t: 'funnel_open', sid: 'XYZ', device: 'phone', isNew: true });
  hub.preSend(bad, { t: 'funnel_open', sid: newSid(), device: 'tablet', isNew: true });
  hub.preSend(bad, { t: 'funnel_open', sid: newSid(), device: 'phone', isNew: 'yes' });
  hub.preSend(bad, { t: 'funnel_fail', sid: newSid(), device: 'phone', reason: 'gpu_melted' });

  // cross-IP: the same sid from another address is never adopted
  const x0 = f.stats.crossIp;
  const thief = hub.join({ ip: '192.0.2.99' });
  hub.liveSend(thief, { t: 'funnel_handoff', sid, device: 'desktop', isNew: false, resuming: true, loadMs: 100 });
  const tp = hub.probe('192.0.2.98');
  hub.preSend(tp, { t: 'funnel_open', sid, device: 'desktop', isNew: false, resuming: true });
  assert.equal(f.stats.crossIp - x0, 2);
  hub.liveSend(thief, { t: 'funnel_ev', m: 'tut:walk' });

  stats.flush();
  const d = daily(dir);
  assert.equal(d.page_open, 1 + 8 + 6); // a one-shot funnel_fail {isNew} opens its session too (capped at 8 per address)
  assert.equal(d.onb_welcome, 1);
  assert.equal(d['tut:walk'], undefined);
  assert.equal(d.first_move, undefined);
  assert.deepEqual(readTable(dir, 'stats_funnel_fail'), { asset_error: 4 });
  assert.deepEqual(readTable(dir, 'stats_funnel_load'), { lt_3s: 1 }); // the thief's loadMs went nowhere
});

test('first_course: a course completion announced to a live connection credits it once per session, by any path', (t) => {
  const dir = tempDir(t);
  const hub = mockHub();
  const stats = attach(t, hub, dir);
  const { conn } = newVisitor(hub, { ip: '203.0.113.30' });
  hub.year.emit('course_complete', { conn }); // e.g. GEOL 101 passed by a book read
  hub.year.emit('course_complete', { conn }); // a second course: still once per session
  hub.year.emit('course_complete', {}); // no connection: nobody
  const b = newVisitor(hub, { ip: '203.0.113.31' });
  hub.year.emit('class_start', { conn: b.conn }); // a class started is not a course passed
  stats.flush();
  const d = daily(dir);
  assert.equal(d.first_course, 1);
  assert.equal(d.first_class, 1);
});

test('server-verified milestones: class, chat, pm, sign-up with UNR, UNR verify, errand and quest safety net', (t) => {
  const dir = tempDir(t);
  const hub = mockHub();
  const stats = attach(t, hub, dir);
  const f = stats.funnel;
  const { conn } = newVisitor(hub, { ip: '203.0.113.20' });
  hub.year.emit('class_start', { conn });
  hub.year.emit('class_start', { conn }); // once per session
  hub.chat.emit('pm', { conn });
  hub.chat.emit('chat', { conn, ch: 'campus' });
  hub.chat.emit('chat', { ch: 'campus' }); // an event without its connection credits nobody
  hub.signIn(conn, 'NewAcct00001', hub.now()); // created now: still a first session
  hub.chat.emit('account_new', { conn, pid: 'NewAcct00001', unr: true }); // signed up with a UNR address
  f.onErrandAccept(conn);
  hub.year.emit('quest_deed', { conn });
  const b = newVisitor(hub, { ip: '203.0.113.22' });
  hub.year.emit('quest_deed', { conn: b.conn }); // the safety net alone
  hub.signIn(b.conn, 'NewAcct00002', hub.now());
  hub.chat.emit('account_new', { conn: b.conn, pid: 'NewAcct00002', unr: false });
  hub.chat.emit('unr_verified', { conn: b.conn, pid: 'NewAcct00002' });
  stats.flush();
  const d = daily(dir);
  assert.equal(d.first_class, 1);
  assert.equal(d.first_chat, 1);
  assert.equal(d.signup_done, 2);
  assert.equal(d.unr_verified, 2);
  assert.equal(d.first_quest, 2);
  assert.equal(d.page_open, 2);
});

test('play time accrues only while connected; reload continuity keeps one session, one page_open, one exit', (t) => {
  const dir = tempDir(t);
  const hub = mockHub();
  const stats = attach(t, hub, dir, { exitGraceMs: 30_000 });
  const f = stats.funnel;
  const ip = '203.0.113.21';
  const { conn, sid } = newVisitor(hub, { ip, loadMs: 7000 });
  hub.liveSend(conn, { t: 'funnel_ev', m: 'onb_step1' });
  hub.advance(90_000); f.sweep(hub.now());
  hub.leave(conn); // the sign-up reload
  hub.advance(20_000); f.sweep(hub.now());
  // the reloaded page: probe (resuming), then the game socket
  const p = hub.probe(ip);
  hub.preSend(p, { t: 'funnel_open', sid, device: 'desktop', isNew: false, resuming: true });
  hub.advance(3_000); f.sweep(hub.now());
  const c2 = hub.join({ ip });
  hub.liveSend(c2, { t: 'funnel_handoff', sid, device: 'desktop', isNew: false, resuming: true, loadMs: 1000 });
  hub.preClose(p, 1000);
  hub.advance(29_000); f.sweep(hub.now()); // 119 s connected
  stats.flush();
  assert.equal(daily(dir).play_2m, undefined, 'away time never counts');
  hub.advance(1_000); f.sweep(hub.now()); // 120 s
  hub.liveSend(c2, { t: 'funnel_ev', m: 'onb_step2' });
  stats.flush();
  let d = daily(dir);
  assert.equal(d.play_2m, 1);
  assert.equal(d.page_open, 1);
  assert.equal(d.world_ready, 1);
  assert.deepEqual(readTable(dir, 'stats_funnel_load'), { '6s_10s': 1 }); // the first load only
  assert.deepEqual(exits(dir), {});
  // a reload slower than the grace: the session ended; the resuming handoff counts nothing twice
  hub.leave(c2);
  hub.advance(EXIT_GRACE_MS + 1); f.sweep(hub.now());
  const c3 = hub.join({ ip });
  hub.liveSend(c3, { t: 'funnel_handoff', sid, device: 'desktop', isNew: false, resuming: true, loadMs: 1000 });
  hub.liveSend(c3, { t: 'funnel_ev', m: 'tut:walk' });
  stats.flush();
  d = daily(dir);
  assert.equal(d.page_open, 1);
  assert.equal(d['tut:walk'], undefined);
  assert.deepEqual(exits(dir), { onb_step2: 1 });
  assert.equal(f.activeSessions, 0);
});

test('owner mid-session sign-in retracts everything (returned_next_day too) and stays excluded after sign-out; ambient bots ignored', (t) => {
  const dir = tempDir(t);
  const hub = mockHub();
  const stats = attach(t, hub, dir, { exitGraceMs: 1000 }, { STATS_EXCLUDE_PIDS: OWNER });
  const f = stats.funnel;
  const { conn, sid } = newVisitor(hub, { ip: '203.0.113.30' });
  hub.liveSend(conn, { t: 'funnel_ev', m: 'onb_welcome' });
  hub.state(conn, 140, 507, { first: true });
  hub.state(conn, 145, 507);
  hub.advance(150_000); f.sweep(hub.now());
  stats.flush();
  assert.equal(daily(dir).play_2m, 1);
  // signs in as the owner: everything this session credited goes
  hub.signIn(conn, OWNER, T0 - 30 * 86_400_000);
  stats.flush();
  for (const [k, v] of Object.entries(daily(dir))) assert.equal(v, 0, k);
  assert.deepEqual(Object.values(readTable(dir, 'stats_funnel_load')), [0]);
  // signs out: still excluded on this socket and this session
  hub.signOut(conn);
  hub.chat.emit('chat', { conn, ch: 'campus' });
  hub.liveSend(conn, { t: 'funnel_ev', m: 'tut:walk' });
  hub.advance(400_000); f.sweep(hub.now());
  hub.leave(conn);
  hub.advance(2000); f.sweep(hub.now());
  // a reload of the same tab, now signed out: still excluded
  const c2 = hub.join({ ip: '203.0.113.30' });
  hub.liveSend(c2, { t: 'funnel_handoff', sid, device: 'desktop', isNew: false, resuming: true });
  stats.flush();
  for (const [k, v] of Object.entries(daily(dir))) assert.equal(v, 0, k);
  assert.deepEqual(exits(dir), {});

  // next day: an owner perk holder and an admin come back with a first day of yesterday: no return credit
  hub.setNow(renoDayStartOf(dayAfter(DAY)) + 9 * 3_600_000);
  hub.perks.add('PerkPid00001');
  const perk = hub.join({ ip: '203.0.113.31', pid: 'PerkPid00001', created: T0 });
  hub.liveSend(perk, { t: 'funnel_handoff', sid: newSid(), device: 'phone', isNew: false, firstDay: DAY });
  const admin = hub.join({ ip: '203.0.113.32', pid: 'AdminPid0001', created: T0, admin: true });
  hub.liveSend(admin, { t: 'funnel_handoff', sid: newSid(), device: 'phone', isNew: false, firstDay: DAY });
  // a returning visitor credits, then signs into the owner account mid-session: the credit is retracted
  const r = hub.join({ ip: '203.0.113.33' });
  hub.liveSend(r, { t: 'funnel_handoff', sid: newSid(), device: 'phone', isNew: false, firstDay: DAY });
  stats.flush();
  assert.equal(daily(dir, DAY).returned_next_day, 1);
  hub.signIn(r, OWNER, T0 - 30 * 86_400_000);
  // bots: never a session, never a credit
  const bot = hub.addBot();
  hub.chat.emit('chat', { conn: bot, ch: 'campus' });
  stats.flush();
  assert.equal(daily(dir, DAY).returned_next_day, 0);
  assert.equal(bot.sent.length, 0);
  void f;
});

test('Reno midnight: an open session keeps its cohort day (milestones, play time, exit); daily caps reset', (t) => {
  const dir = tempDir(t);
  const late = renoDayStartOf(dayAfter(DAY)) - 60_000; // 23:59 Reno on DAY
  const hub = mockHub(late);
  const stats = attach(t, hub, dir, { exitGraceMs: 30_000, maxSessionsPerVisitorPerDay: 1 });
  const f = stats.funnel;
  const { conn } = newVisitor(hub, { ip: '203.0.113.40', device: 'phone' });
  // the same address is capped at 1 first session today ...
  const p = hub.probe('203.0.113.40');
  hub.preSend(p, { t: 'funnel_open', sid: newSid(), device: 'phone', isNew: true });
  hub.advance(5 * 60_000); f.sweep(hub.now()); // past midnight
  hub.liveSend(conn, { t: 'funnel_ev', m: 'tut:walk' });
  hub.year.emit('class_start', { conn });
  // ... and after midnight it may open one again (new salt, new day)
  const p2 = hub.probe('203.0.113.40');
  hub.preSend(p2, { t: 'funnel_open', sid: newSid(), device: 'phone', isNew: true });
  hub.leave(conn);
  hub.advance(31_000); f.sweep(hub.now());
  stats.flush();
  const next = dayAfter(DAY);
  const d0 = daily(dir, DAY);
  assert.equal(d0.page_open, 1);
  assert.equal(d0['tut:walk'], 1);
  assert.equal(d0.first_class, 1);
  assert.equal(d0.play_2m, 1);
  assert.equal(d0.play_5m, 1);
  assert.deepEqual(exits(dir, DAY), { first_class: 1 }); // the last milestone reached, in time order
  assert.deepEqual(daily(dir, next), { page_open: 1 });
});

test('Reno midnight: a 23:59 sign-up or guest save keeps its own session after midnight (reload, sign-in, guest attach)', (t) => {
  const dir = tempDir(t);
  const midnight = renoDayStartOf(dayAfter(DAY));
  const hub = mockHub(midnight - 90_000); // 23:58:30 Reno on DAY
  const stats = attach(t, hub, dir, { exitGraceMs: 120_000 }); // the reload lands inside the grace
  const f = stats.funnel;
  // (1) signs up at 23:59, reloads, the game socket comes back at 00:00:10 signed in
  const ip = '203.0.113.50';
  const { conn, sid } = newVisitor(hub, { ip });
  hub.liveSend(conn, { t: 'funnel_ev', m: 'onb_welcome' });
  hub.setNow(midnight - 60_000);
  const created = hub.now();
  hub.signIn(conn, 'NewAcct00001', created);
  hub.chat.emit('account_new', { conn, pid: 'NewAcct00001' });
  hub.leave(conn); // the sign-up reload
  // (2) another new guest, still connected across midnight, signs into an account made at 23:59:30 on another tab
  hub.setNow(midnight - 45_000);
  const v2 = newVisitor(hub, { ip: '203.0.113.51' });
  hub.liveSend(v2.conn, { t: 'funnel_ev', m: 'onb_welcome' });
  // (3) another new guest, still connected across midnight, gets its 23:59:40 guest save attached
  const v3 = newVisitor(hub, { ip: '203.0.113.52' });
  hub.liveSend(v3.conn, { t: 'funnel_ev', m: 'onb_welcome' });
  hub.setNow(midnight + 10_000); f.sweep(hub.now()); // 00:00:10 Reno on the next day
  const c2 = hub.join({ ip, pid: 'NewAcct00001', created });
  hub.liveSend(c2, { t: 'funnel_handoff', sid, device: 'desktop', isNew: false, resuming: true, loadMs: 1000 });
  hub.liveSend(c2, { t: 'funnel_ev', m: 'tut:walk' });
  hub.signIn(v2.conn, 'NewAcct00002', midnight - 30_000);
  hub.liveSend(v2.conn, { t: 'funnel_ev', m: 'tut:walk' });
  hub.year.emit('guest_holder_attached', { conn: v3.conn, holderId: 'holder-v3', created: midnight - 20_000 });
  hub.liveSend(v3.conn, { t: 'funnel_ev', m: 'tut:walk' });
  stats.flush();
  const d0 = daily(dir, DAY);
  assert.equal(d0.page_open, 3, 'no session is retracted');
  assert.equal(d0.onb_welcome, 3);
  assert.equal(d0.signup_done, 1);
  assert.equal(d0['tut:walk'], 3, 'each session goes on crediting its own cohort day');
  assert.equal(d0.returned_next_day, undefined, 'a session never returns to itself');
  assert.deepEqual(daily(dir, dayAfter(DAY)), {});
  assert.equal(f.activeSessions, 3);
});

test('next-day returns: account, guest save and pure visitor, each once; an old account is not a new visitor', (t) => {
  const dir = tempDir(t);
  const hub = mockHub(renoDayStartOf(dayAfter(DAY)) + 12 * 3_600_000);
  const stats = attach(t, hub, dir);
  const yesterdayMs = T0;
  // account created yesterday: two tabs, counted once
  const a1 = hub.join({ ip: '198.51.100.1', pid: 'RetAcct00001', created: yesterdayMs });
  hub.liveSend(a1, { t: 'funnel_handoff', sid: newSid(), device: 'desktop', isNew: false, firstDay: DAY });
  const a2 = hub.join({ ip: '198.51.100.2', pid: 'RetAcct00001', created: yesterdayMs });
  hub.liveSend(a2, { t: 'funnel_handoff', sid: newSid(), device: 'desktop', isNew: false });
  assert.ok(a1.sent.some((m) => m.t === 'funnel_ack'));
  // guest save created yesterday (year attaches it before the handoff)
  const g = hub.join({ ip: '198.51.100.3' });
  hub.year.emit('guest_holder_attached', { conn: g, holderId: 'holder-xyz', created: yesterdayMs });
  hub.liveSend(g, { t: 'funnel_handoff', sid: newSid(), device: 'phone', isNew: false, firstDay: DAY });
  // pure visitor: client-asserted first day, at most once per address per day
  const v1 = hub.join({ ip: '198.51.100.4' });
  hub.liveSend(v1, { t: 'funnel_handoff', sid: newSid(), device: 'phone', isNew: false, firstDay: DAY });
  const v2 = hub.join({ ip: '198.51.100.4' });
  hub.liveSend(v2, { t: 'funnel_handoff', sid: newSid(), device: 'phone', isNew: false, firstDay: DAY });
  // ... and the same person then signs into an account created yesterday: still one return
  hub.signIn(v1, 'RetAcct00002', yesterdayMs);
  const v3 = hub.join({ ip: '198.51.100.4', pid: 'RetAcct00002', created: yesterdayMs });
  hub.liveSend(v3, { t: 'funnel_handoff', sid: newSid(), device: 'phone', isNew: false });
  // first day two days ago: nothing
  const old = hub.join({ ip: '198.51.100.5' });
  hub.liveSend(old, { t: 'funnel_handoff', sid: newSid(), device: 'phone', isNew: false, firstDay: dayBefore(DAY) });
  // an account from last month claiming to be new: no page_open
  const liar = hub.join({ ip: '198.51.100.6', pid: 'OldAcct00001', created: T0 - 30 * 86_400_000 });
  hub.liveSend(liar, { t: 'funnel_handoff', sid: newSid(), device: 'phone', isNew: true, loadMs: 100 });
  // a new-looking session that signs into an old account mid-session: its counts go (not a first session)
  const { conn: nv } = newVisitor(hub, { ip: '198.51.100.7' });
  hub.liveSend(nv, { t: 'funnel_ev', m: 'onb_welcome' });
  hub.signIn(nv, 'OldAcct00002', T0 - 30 * 86_400_000);
  stats.flush();
  const y = daily(dir, DAY);
  assert.equal(y.returned_next_day, 3);
  const today = daily(dir, dayAfter(DAY));
  assert.equal(today.page_open || 0, 0);
  assert.equal(today.onb_welcome || 0, 0);
});

test('a mid-session guest save from yesterday: not a first session, and one next-day return (parity with sign-in)', (t) => {
  const dir = tempDir(t);
  const hub = mockHub(renoDayStartOf(dayAfter(DAY)) + 12 * 3_600_000);
  const stats = attach(t, hub, dir);
  const next = dayAfter(DAY);
  const { conn: g } = newVisitor(hub, { ip: '198.51.100.20', device: 'phone' });
  hub.liveSend(g, { t: 'funnel_ev', m: 'onb_welcome' });
  hub.year.emit('guest_holder_attached', { conn: g, holderId: 'holder-mid', created: T0 });
  hub.year.emit('guest_holder_attached', { conn: g, holderId: 'holder-mid', created: T0 }); // twice: still once
  // the same guest save on a second tab from another address: the same person, no second count
  const { conn: g2 } = newVisitor(hub, { ip: '198.51.100.21', device: 'phone' });
  hub.year.emit('guest_holder_attached', { conn: g2, holderId: 'holder-mid', created: T0 });
  // a guest save from two days ago: not new, but not a next-day return either
  const { conn: g3 } = newVisitor(hub, { ip: '198.51.100.22', device: 'phone' });
  hub.year.emit('guest_holder_attached', { conn: g3, holderId: 'holder-old', created: T0 - 86_400_000 });
  stats.flush();
  assert.deepEqual(daily(dir, DAY), { returned_next_day: 1 });
  const d = daily(dir, next);
  assert.equal(d.page_open || 0, 0);
  assert.equal(d.onb_welcome || 0, 0);
  assert.equal(d.world_ready || 0, 0);
});

test('first_move: a hub teleport re-anchors the spawn without crediting; a real walk of 1.5 m then does', (t) => {
  const dir = tempDir(t);
  const hub = mockHub();
  const stats = attach(t, hub, dir);
  const { conn } = newVisitor(hub, { ip: '203.0.113.60' });
  hub.state(conn, 140, 507, { first: true });
  hub.state(conn, 400, 900, { teleported: true }); // far away, but the server moved it
  hub.state(conn, 400.5, 900.5);                   // < 1.5 m from the new anchor
  stats.flush();
  assert.equal(daily(dir).first_move, undefined);
  hub.state(conn, 401.6, 900);                     // >= 1.5 m from the new anchor
  hub.state(conn, 420, 900);                       // once per session
  stats.flush();
  assert.equal(daily(dir).first_move, 1);
});

test('live wrapper: only a parsed funnel_* object is the funnel\'s; other frames reach the hub uncharged', (t) => {
  const dir = tempDir(t);
  const hub = mockHub();
  const stats = attach(t, hub, dir);
  const f = stats.funnel;
  const { conn } = newVisitor(hub, { ip: '203.0.113.61' });
  const frames0 = f.stats.frames, inv0 = f.stats.invalid, bytes0 = conn.bytesIn || 0;
  hub.liveSend(conn, { t: 'chat', ch: 'campus', meta: { t: 'funnel_ev' } }); // the text matches, the frame is not ours
  assert.deepEqual(conn.hubGot.at(-1), { t: 'chat', ch: 'campus', meta: { t: 'funnel_ev' } });
  // malformed JSON that mentions funnel_: the hub's own handler gets it (the mock hub's JSON.parse throws)
  assert.throws(() => conn.ws.emit('message', Buffer.from('{"t":"funnel_ev",'), false), SyntaxError);
  assert.equal(f.stats.frames, frames0);
  assert.equal(f.stats.invalid, inv0);
  assert.equal(conn.bytesIn || 0, bytes0);
  // an oversized funnel_* frame is still the funnel's (invalid, never the hub's)
  const n = conn.hubGot.length;
  hub.liveSend(conn, { t: 'funnel_ev', m: 'onb_welcome', pad: 'x'.repeat(1500) });
  assert.equal(conn.hubGot.length, n);
  assert.equal(f.stats.invalid, inv0 + 1);
});

test('store: migration v2, additive deltas clamp at 0, restarts accumulate, prune 400 days on every table', (t) => {
  const dir = tempDir(t);
  const file = join(dir, 'stats.sqlite');
  let s = openStatsStore({ file });
  assert.equal(Number(s.db.prepare('PRAGMA user_version').get().user_version), 2);
  assert.equal(s.hasFunnel(), true);
  const old = dayBefore(DAY, 400);
  s.flushBatch([], null, null, {
    daily: [{ day: DAY, device: 'phone', key: 'page_open', n: 3 }, { day: old, device: 'phone', key: 'page_open', n: 5 }],
    exit: [{ day: DAY, device: 'phone', key: 'page_open', n: -2 }], // a retraction of a row that does not exist: 0
    load: [{ day: DAY, device: 'phone', key: 'lt_3s', n: 1 }],
    fail: [{ day: old, device: 'desktop', key: 'asset_error', n: 1 }, { day: DAY, device: 'tablet', key: 'asset_error', n: 1 }],
  });
  s.close();
  s = openStatsStore({ file }); // a restart: counts add up
  s.flushBatch([], null, null, { daily: [{ day: DAY, device: 'phone', key: 'page_open', n: 2 }, { day: DAY, device: 'phone', key: 'world_ready', n: -4 }] });
  let w = s.readFunnelWindow({ minDay: dayBefore(DAY, 500) });
  const get = (list, day, key) => list.filter((r) => r.day === day && r.key === key).reduce((a, r) => a + r.count, 0);
  assert.equal(get(w.daily, DAY, 'page_open'), 5);
  assert.equal(get(w.daily, DAY, 'world_ready'), 0);
  assert.equal(get(w.exit, DAY, 'page_open'), 0);
  assert.equal(get(w.daily, old, 'page_open'), 5);
  assert.equal(w.fail.length, 1); // the bad device was dropped
  // flushBatch with a prune cutoff drops old days in stats_daily and all four funnel tables, and old deltas
  s.flushBatch([], dayBefore(DAY, 399), null, { daily: [{ day: old, device: 'phone', key: 'page_open', n: 1 }] });
  w = s.readFunnelWindow({ minDay: dayBefore(DAY, 500) });
  assert.equal(get(w.daily, old, 'page_open'), 0);
  assert.equal(w.fail.length, 0);
  // pruneBefore as well
  s.flushBatch([], null, null, { load: [{ day: dayBefore(DAY, 1), device: 'desktop', key: 'gte_20s', n: 1 }] });
  assert.ok(s.pruneBefore(DAY) >= 1);
  w = s.readFunnelWindow({ minDay: dayBefore(DAY, 500) });
  assert.equal(w.load.filter((r) => r.day < DAY).length, 0);
  assert.deepEqual(s.readFunnelWindow({ minDay: DAY, device: 'desktop' }).daily, []);
  s.close();
});

test('v1 database: read-only CLI prints a clean empty funnel (no "no such table"), never migrates it', (t) => {
  const dir = tempDir(t);
  const file = join(dir, 'stats.sqlite');
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE stats_daily (day TEXT PRIMARY KEY, distinct_players INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE stats_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL); PRAGMA user_version = 1;`);
  db.prepare('INSERT INTO stats_daily (day, distinct_players) VALUES (?, 3)').run(DAY);
  db.close();
  const lines = [];
  assert.equal(runCli(['stats', 'funnel'], { env: { DATA_DIR: dir }, out: (l) => lines.push(l), nowMs: T0 }), 0);
  assert.match(lines.join('\n'), /no first-session funnel data/);
  assert.doesNotMatch(lines.join('\n'), /no such table|error/i);
  const js = [];
  assert.equal(runCli(['stats', 'funnel', '--json', '--days', '30', '--device', 'phone'], { env: { DATA_DIR: dir }, out: (l) => js.push(l), nowMs: T0 }), 0);
  const p = JSON.parse(js.join('\n'));
  assert.equal(p.device, 'phone');
  assert.equal(p.daysRequested, 30);
  assert.deepEqual(p.cohortDays, []);
  assert.equal(p.steps.length, FUNNEL_MILESTONES.length);
  assert.equal(p.steps[0].count, 0);
  // the daily report still reads the v1 file
  const daily1 = [];
  assert.equal(runCli(['stats', '--days', '400'], { env: { DATA_DIR: dir }, out: (l) => daily1.push(l), nowMs: T0 }), 0);
  const ro = new DatabaseSync(file, { readOnly: true });
  assert.equal(Number(ro.prepare('PRAGMA user_version').get().user_version), 1);
  ro.close();
  // usage errors
  const e = [];
  assert.equal(runCli(['stats', 'funnel', '--device', 'tablet'], { env: { DATA_DIR: dir }, out: (l) => e.push(l), nowMs: T0 }), 2);
  assert.equal(runCli(['stats', 'funnel', '--days', '0'], { env: { DATA_DIR: dir }, out: (l) => e.push(l), nowMs: T0 }), 2);
  assert.equal(runCli(['stats', 'funnel', 'extra'], { env: { DATA_DIR: dir }, out: (l) => e.push(l), nowMs: T0 }), 2);
  // an empty DATA_DIR: nothing is created
  const empty = tempDir(t);
  const o = [];
  assert.equal(runCli(['stats', 'funnel'], { env: { DATA_DIR: empty }, out: (l) => o.push(l), nowMs: T0 }), 0);
  assert.equal(existsSync(join(empty, 'stats.sqlite')), false);
});

// ---------------------------------------------------------------------------------------------------------------------
// The 50-visitor run.

const PATH_CREATOR = [
  ['ev', 'onb_welcome'], ['ev', 'onb_step1'], ['ev', 'onb_step2'], ['ev', 'onb_created'], ['move', 'first_move'],
  ['ev', 'tut:walk'], ['ev', 'tut:camera'], ['ev', 'tut:run'], ['ev', 'tut:jump'], ['ev', 'tut:broom-mount'],
  ['ev', 'tut:broom-fly'], ['ev', 'tut:broom-land'], ['ev', 'tut:done'], ['ev', 'first_quest'], ['class', 'first_class'],
  ['chat', 'first_chat'], ['ev', 'signup_prompt'], ['signup', 'signup_done'], ['unr', 'unr_verified'],
  ['play', 'play_2m'], ['play', 'play_5m'], ['play', 'play_10m'], ['play', 'play_20m'],
];
const PATH_VISITOR = [
  ['ev', 'onb_welcome'], ['ev', 'onb_visitor'], ['move', 'first_move'], ['chat', 'first_chat'], ['ev', 'signup_prompt'],
  ['play', 'play_2m'], ['play', 'play_5m'],
];
const PATH_SKIPPER = [
  ['ev', 'onb_welcome'], ['ev', 'onb_step1'], ['ev', 'onb_created'], ['move', 'first_move'], ['ev', 'tut:walk'],
  ['ev', 'tut:skipped'], ['errand', 'first_quest'], ['play', 'play_2m'],
];
const PLAY_AT = { play_2m: 120_000, play_5m: 300_000, play_10m: 600_000, play_20m: 1_200_000 };

/** Runs 50 new visitors on DAY and the next-day returns; returns the expected tallies. */
function simulate50(hub, f) {
  const expect = { daily: {}, exit: {}, load: {}, fail: {}, byDevice: { phone: 0, desktop: 0 } };
  const add = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };
  const accounts = [];
  const pureReturners = [];
  for (let i = 0; i < 50; i++) {
    hub.setNow(T0 + i * 60_000);
    const ip = `203.0.113.${100 + i}`;
    const device = i % 3 === 0 ? 'phone' : 'desktop';
    const sid = newSid();
    // most pages are same-host (a load probe); a few are two-port style (the handoff opens the session)
    const viaProbe = i % 7 !== 6 || i % 10 === 4 || [3, 8, 11, 17, 29].includes(i);
    const step = (ms) => { hub.advance(ms); f.sweep(hub.now()); };
    add(expect.daily, 'page_open'); add(expect.byDevice, device);
    let last = 'page_open';
    // load failures
    if (i === 3 || i === 17) {
      const p = hub.probe(ip);
      hub.preSend(p, { t: 'funnel_fail', sid, device, reason: 'webgl_unsupported', isNew: true });
      hub.preClose(p, 1001);
      add(expect.fail, 'webgl_unsupported'); add(expect.exit, 'page_open');
      continue;
    }
    let probe = null;
    if (viaProbe) {
      probe = hub.probe(ip);
      hub.preSend(probe, { t: 'funnel_open', sid, device, isNew: true });
    }
    if (i === 8) {
      hub.preSend(probe, { t: 'funnel_fail', sid, device, reason: 'asset_error' });
      hub.preClose(probe, 1000);
      add(expect.fail, 'asset_error'); add(expect.exit, 'page_open');
      continue;
    }
    if (i === 11 || i === 29) {
      // a network drop while loading: the client reopens its probe, the session carries on
      hub.preClose(probe, 1006);
      step(500);
      probe = hub.probe(ip);
      hub.preSend(probe, { t: 'funnel_open', sid, device, isNew: false, resuming: true });
      add(expect.fail, 'ws_disconnect_before_ready');
    }
    if (i % 10 === 4) {
      // left while the campus was still loading (tab closed: 1001)
      step(4000);
      hub.preClose(probe, 1001);
      step(EXIT_GRACE_MS + 1);
      add(expect.exit, 'page_open');
      continue;
    }
    const loadMs = [1800, 4200, 7300, 12_500, 25_000][i % 5];
    step(Math.min(loadMs, 5000));
    const conn = hub.join({ ip });
    hub.liveSend(conn, { t: 'funnel_handoff', sid, device, isNew: !viaProbe, ...(viaProbe ? { resuming: true } : {}), loadMs });
    if (probe) hub.preClose(probe, 1000); // the clean handoff close: never a failure
    add(expect.daily, 'world_ready'); add(expect.load, bucketLoadMs(loadMs)); last = 'world_ready';
    const path = i % 5 === 1 ? PATH_VISITOR : i % 5 === 2 ? PATH_SKIPPER : PATH_CREATOR;
    const depth = (i * 7) % (path.length + 1); // how far this visitor gets
    let played = 0;
    let pid = null;
    let state = null;
    for (const [kind, m] of path.slice(0, depth)) {
      if (kind !== 'play') { step(1000); played += 1000; } // a second between actions (the client's own pace)
      if (kind === 'ev') hub.liveSend(conn, { t: 'funnel_ev', m });
      else if (kind === 'move') { hub.state(conn, 140, 507, { first: true }); state = 1; hub.state(conn, 142, 507); }
      else if (kind === 'class') hub.year.emit('class_start', { conn });
      else if (kind === 'chat') hub.chat.emit('chat', { conn, ch: 'near' });
      else if (kind === 'errand') f.onErrandAccept(conn);
      else if (kind === 'signup') {
        pid = `Acct${String(i).padStart(8, '0')}`;
        hub.signIn(conn, pid, hub.now());
        hub.chat.emit('account_new', { conn, pid, unr: false });
      } else if (kind === 'unr') hub.chat.emit('unr_verified', { conn, pid });
      else if (kind === 'play') { const need = PLAY_AT[m] - played; step(need); played += need; }
      add(expect.daily, m); last = m;
    }
    void state;
    // one in four signed-up visitors reloads (the sign-up page restart) and plays on
    if (pid && i % 4 === 0) {
      hub.leave(conn);
      step(3000);
      const p2 = hub.probe(ip);
      hub.preSend(p2, { t: 'funnel_open', sid, device, isNew: false, resuming: true });
      const c2 = hub.join({ ip, pid, created: hub.now() - 60_000 });
      hub.liveSend(c2, { t: 'funnel_handoff', sid, device, isNew: false, resuming: true, loadMs: 900 });
      hub.preClose(p2, 1000);
      step(1000);
      hub.leave(c2);
    } else {
      step(1000);
      hub.leave(conn);
    }
    add(expect.exit, last);
    if (pid) accounts.push({ pid, device, created: hub.now() });
    else if (i % 2 === 1) pureReturners.push({ ip, device });
  }
  // the owner: a new-looking tab that signs into the excluded account mid-session (fully retracted)
  {
    hub.setNow(T0 + 55 * 60_000);
    const sid = newSid();
    const p = hub.probe('192.0.2.200');
    hub.preSend(p, { t: 'funnel_open', sid, device: 'desktop', isNew: true });
    const c = hub.join({ ip: '192.0.2.200' });
    hub.liveSend(c, { t: 'funnel_handoff', sid, device: 'desktop', isNew: false, resuming: true, loadMs: 1000 });
    hub.preClose(p, 1000);
    hub.liveSend(c, { t: 'funnel_ev', m: 'onb_welcome' });
    hub.signIn(c, OWNER, T0 - 90 * 86_400_000);
    hub.liveSend(c, { t: 'funnel_ev', m: 'tut:walk' });
    hub.leave(c);
  }
  // ambient bots
  for (let b = 0; b < 3; b++) { const bot = hub.addBot(); hub.chat.emit('chat', { conn: bot, ch: 'campus' }); }
  // end of day: every grace runs out
  hub.advance(EXIT_GRACE_MS + 1); f.sweep(hub.now());

  // next day: half the accounts and the pure visitors come back; the owner too (no credit)
  hub.setNow(renoDayStartOf(dayAfter(DAY)) + 11 * 3_600_000);
  f.sweep(hub.now());
  let returned = { phone: 0, desktop: 0 };
  accounts.forEach((a, k) => {
    if (k % 2) return;
    const c = hub.join({ ip: `198.18.0.${k + 1}`, pid: a.pid, created: a.created });
    hub.liveSend(c, { t: 'funnel_handoff', sid: newSid(), device: a.device, isNew: false, firstDay: DAY });
    returned[a.device]++;
    hub.leave(c);
  });
  for (const v of pureReturners) {
    const c = hub.join({ ip: v.ip });
    hub.liveSend(c, { t: 'funnel_handoff', sid: newSid(), device: v.device, isNew: false, firstDay: DAY });
    returned[v.device]++;
    hub.leave(c);
  }
  const o = hub.join({ ip: '192.0.2.200', pid: OWNER, created: T0 - 90 * 86_400_000 });
  hub.liveSend(o, { t: 'funnel_handoff', sid: newSid(), device: 'desktop', isNew: false, firstDay: DAY });
  hub.leave(o);
  add(expect.daily, 'returned_next_day', returned.phone + returned.desktop);
  expect.returned = returned;
  return expect;
}

test('50-visitor simulated run: `stats funnel` table and --json, device filter, and the PII proof', (t) => {
  const dir = tempDir(t);
  const hub = mockHub();
  const stats = attach(t, hub, dir, {}, { STATS_EXCLUDE_PIDS: OWNER });
  const f = stats.funnel;
  const expect = simulate50(hub, f);
  stats.flush(hub.now());

  // the database matches the script
  const d = daily(dir);
  for (const m of FUNNEL_MILESTONES) assert.equal(d[m] || 0, expect.daily[m] || 0, m);
  assert.equal(d.page_open, 50);
  const ex = exits(dir);
  for (const [k, v] of Object.entries(expect.exit)) assert.equal(ex[k], v, `exit ${k}`);
  assert.equal(Object.values(ex).reduce((a, b) => a + b, 0), 50);
  assert.deepEqual(readTable(dir, 'stats_funnel_load'), expect.load);
  assert.deepEqual(readTable(dir, 'stats_funnel_fail'), { webgl_unsupported: 2, asset_error: 1, ws_disconnect_before_ready: 2 });

  // the CLI (read-only, as the operator runs it)
  const nowMs = hub.now();
  const lines = [];
  assert.equal(runCli(['stats', 'funnel', '--days', '7'], { env: { DATA_DIR: dir }, out: (l) => lines.push(l), nowMs }), 0);
  const table = lines.join('\n');
  if (process.env.FUNNEL_PRINT === '1') process.stdout.write(`\n${table}\n`);
  assert.match(table, /First-session funnel \(America\/Los_Angeles, last 7 days, all devices; 1 cohort day with data\)/); // the next-day returns credit the cohort day
  assert.match(table, /^milestone\s+count\s+% start\s+% prev\s+drop$/m);
  assert.match(table, /^page_open\s+50\s+100\.0%\s+-\s+-$/m);
  assert.match(table, /^Last milestone before leaving$/m);
  assert.match(table, /^3D world load time$/m);
  assert.match(table, /^Load failures$/m);
  assert.match(table, /^webgl_unsupported\s+2$/m);
  assert.match(table, /^asset_error\s+1$/m);
  assert.match(table, /^ws_disconnect_before_ready\s+2$/m);
  const js = [];
  assert.equal(runCli(['stats', 'funnel', '--json'], { env: { DATA_DIR: dir }, out: (l) => js.push(l), nowMs }), 0);
  const p = JSON.parse(js.join('\n'));
  assert.deepEqual(Object.keys(p), ['version', 'tz', 'generatedAt', 'daysRequested', 'device', 'cohortDays', 'steps', 'exits', 'loadBuckets', 'loadFailures']);
  assert.deepEqual(p.cohortDays, [DAY]);
  assert.equal(p.steps[0].milestone, 'page_open');
  assert.equal(p.steps[0].count, 50);
  assert.equal(p.steps[0].pctStart, 100);
  const wr = p.steps.find((s) => s.milestone === 'world_ready');
  assert.equal(wr.count, expect.daily.world_ready);
  assert.equal(wr.drop, 50 - expect.daily.world_ready);
  assert.equal(wr.pctPrev, Math.round((expect.daily.world_ready / 50) * 1000) / 10);
  assert.equal(p.steps.find((s) => s.milestone === 'returned_next_day').count, expect.daily.returned_next_day);
  assert.equal(p.exits.reduce((a, e) => a + e.exits, 0), 50);
  assert.equal(p.loadBuckets.reduce((a, b) => a + b.count, 0), expect.daily.world_ready);
  assert.deepEqual(p.loadFailures, { webgl_unsupported: 2, asset_error: 1, ws_disconnect_before_ready: 2 });
  // device filter
  const ph = [];
  assert.equal(runCli(['stats', 'funnel', '--json', '--device', 'phone'], { env: { DATA_DIR: dir }, out: (l) => ph.push(l), nowMs }), 0);
  const pp = JSON.parse(ph.join('\n'));
  assert.equal(pp.steps[0].count, expect.byDevice.phone);
  assert.equal(pp.steps.find((s) => s.milestone === 'returned_next_day').count, expect.returned.phone);
  // the CLI reads its clock from nowMs, not the wall clock: 30 days on, the 14-day window holds nothing
  const late = [];
  assert.equal(runCli(['stats', 'funnel', '--json'], { env: { DATA_DIR: dir }, out: (l) => late.push(l), nowMs: nowMs + 30 * 86_400_000 }), 0);
  const pl = JSON.parse(late.join('\n'));
  assert.deepEqual(pl.cohortDays, []);
  assert.equal(pl.steps[0].count, 0);
  assert.equal(p.steps[0].count, 50); // the same database at hub.now()

  // PII proof: the columns of every table ...
  stats.close();
  const db = new DatabaseSync(join(dir, 'stats.sqlite'), { readOnly: true });
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name);
  assert.deepEqual(tables.filter((n) => n.startsWith('stats_funnel_')).sort(), ['stats_funnel_daily', 'stats_funnel_exit', 'stats_funnel_fail', 'stats_funnel_load']);
  const ALLOWED_FUNNEL_COLS = new Set(['day', 'device', 'milestone', 'bucket', 'reason', 'count', 'updated_at']);
  // no column that could hold a person: an address, a hash of one, an e-mail, an account or holder id, a name, a tab id
  const PII_COL = /(^|_)(ip|ips|addr|address|email|mail|pid|uid|sid|token|holder|agent|ua|name|nick|hash|user|account_id)(_|$)/i;
  for (const tbl of tables) {
    const cols = db.prepare(`PRAGMA table_info(${tbl})`).all().map((r) => r.name);
    for (const c of cols) {
      if (tbl.startsWith('stats_funnel_')) assert.ok(ALLOWED_FUNNEL_COLS.has(c), `${tbl}.${c}`);
      assert.doesNotMatch(c, PII_COL, `${tbl}.${c}`);
    }
  }
  // ... every value in every table ...
  const secrets = [OWNER, '203.0.113.', '198.18.0.', '192.0.2.', 'Acct0000', 'holder', '@'];
  const sidRe = /[0-9a-f]{16,}/;
  for (const tbl of tables) {
    for (const row of db.prepare(`SELECT * FROM ${tbl}`).all()) {
      for (const v of Object.values(row)) {
        const s = String(v);
        for (const sec of secrets) assert.equal(s.includes(sec), false, `${tbl}: ${s}`);
        assert.doesNotMatch(s, sidRe, `${tbl}: ${s}`);
      }
    }
  }
  db.close();
  // ... and the bytes of the database files
  for (const name of ['stats.sqlite', 'stats.sqlite-wal']) {
    const file = join(dir, name);
    if (!existsSync(file)) continue;
    const bytes = readFileSync(file).toString('latin1');
    for (const sec of [OWNER, '203.0.113.1', '198.18.0.1', '192.0.2.200', 'Acct00000000']) assert.equal(bytes.includes(sec), false, `${name}: ${sec}`);
  }
});

test('close(): open and grace-period sessions end and flush in one transaction (retractions kept)', (t) => {
  const dir = tempDir(t);
  const hub = mockHub();
  const stats = attachStats(hub, { DATA_DIR: dir, STATS_ENABLED: '1', STATS_EXCLUDE_PIDS: OWNER }, {
    force: true, flushIntervalMs: 0, latestIntervalMs: 0, latestFile: null, dbFile: join(dir, 'stats.sqlite'), funnel: { sweepMs: 0 },
  });
  const a = newVisitor(hub, { ip: '203.0.113.50' });
  hub.liveSend(a.conn, { t: 'funnel_ev', m: 'onb_visitor' });
  const b = newVisitor(hub, { ip: '203.0.113.51' });
  hub.leave(b.conn); // in its grace
  const o = newVisitor(hub, { ip: '203.0.113.52' });
  hub.signIn(o.conn, OWNER, T0 - 86_400_000 * 9);
  stats.close();
  assert.equal(hub.funnel, null);
  assert.deepEqual(exits(dir), { onb_visitor: 1, world_ready: 1 });
  assert.equal(daily(dir).page_open, 2);
});

test('createFunnel alone attaches to hub.funnel and detaches on close', () => {
  const hub = mockHub();
  const f = createFunnel({ hub, now: hub.now, opts: { sweepMs: 0 } });
  assert.equal(hub.funnel, f);
  assert.equal(f.advertised, true);
  f.close();
  assert.equal(hub.funnel, null);
});

test('Campus Guide milestones: guide_talk only while the guide is attached, guide_chat from the server only', (t) => {
  const dir = tempDir(t);
  const hub = mockHub();
  const stats = attach(t, hub, dir);
  const f = stats.funnel;
  const off = newVisitor(hub, { ip: '203.0.113.40' });
  hub.liveSend(off.conn, { t: 'funnel_ev', m: 'guide_talk' }); // no hub.campusGuide: ignored
  hub.campusGuide = { advertised: true };
  const on = newVisitor(hub, { ip: '203.0.113.41' });
  hub.liveSend(on.conn, { t: 'funnel_ev', m: 'guide_talk' });
  hub.liveSend(on.conn, { t: 'funnel_ev', m: 'guide_talk' }); // once per session
  hub.liveSend(on.conn, { t: 'funnel_ev', m: 'guide_chat' }); // server-only: a client frame naming it is ignored
  hub.campusGuide = { advertised: false };
  const off2 = newVisitor(hub, { ip: '203.0.113.42' });
  hub.liveSend(off2.conn, { t: 'funnel_ev', m: 'guide_talk' });
  f.onGuideReply(off2.conn);
  f.onGuideReply(off2.conn); // once per session
  f.onGuideReply({ id: 999 }); // an unknown connection credits nobody
  stats.flush();
  const d = daily(dir);
  assert.equal(d.guide_talk, 1);
  assert.equal(d.guide_chat, 1);
  assert.equal(d.page_open, 3);
});
