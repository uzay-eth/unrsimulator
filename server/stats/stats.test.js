// Unit and integration tests for owner-only daily aggregate statistics (server/stats):
// - STATS_ENABLED off: no files, no directory, no SQLite table
// - Ambient bots excluded from distinct players, peak concurrency, play minutes, and chat
// - Visitor deduplication within a Reno day (IPv4, IPv4-mapped, IPv6 /64) and daily salt rotation
// - Tier split (visitor / student / UNR-verified) including mid-session sign-in and UNR verification
// - Day rollover in America/Los_Angeles including spring-forward (23h) and fall-back (25h) DST + 400-day retention
// - Peak concurrent real players and Reno hour recorded
// - Session play minutes on normal close, abrupt close (terminate), and session_replaced (+ session_replaced count)
// - End-to-end chat + year + stats (new accounts, guest saves, returning players, classes, quests, human chat & PMs)
// - Privacy check: no IP, email, name, pid, or chat content stored in stats.sqlite or latest.json
// - CLI (`node server/admin/cli.js stats [--days N] [--json]`) with server running and stopped
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, client, until, LOOK } from '../core/testkit.js';
import { attachYear } from '../year/index.js';
import { TERMS_VERSION } from '../../shared/chat-terms.js';
import { run as runCli } from '../admin/cli.js';
import { attachStats, isStatsEnabled } from './index.js';
import { openStatsStore } from './store.js';
import { renoDayStart, renoNextDayStart, renoParts } from './time.js';

const CHAT = fileURLToPath(new URL('../chat/index.js', import.meta.url));
const TERMS = { terms: TERMS_VERSION, age: true };

function makeTempDir(t, prefix = 'stats-test-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Lightweight mock hub for deterministic clock/DST/event unit tests. */
function makeMockHub(initialMs) {
  let clock = initialMs;
  const joinHooks = [];
  const leaveHooks = [];
  const chatHooks = [];
  const yearHooks = [];
  const conns = new Map();
  const bots = new Map();
  let nextId = 1;

  const hub = {
    conns,
    bots,
    now: () => clock,
    setNow(ms) { clock = ms; },
    advance(ms) { clock += ms; },
    isAmbient: (x) => bots.has(typeof x === 'object' && x ? x.id : x),
    onJoin: (fn) => { joinHooks.push(fn); return () => { const i = joinHooks.indexOf(fn); if (i >= 0) joinHooks.splice(i, 1); }; },
    onLeave: (fn) => { leaveHooks.push(fn); return () => { const i = leaveHooks.indexOf(fn); if (i >= 0) leaveHooks.splice(i, 1); }; },
    log: () => {},
    auth: {
      isUnr: (c) => !!c?.meta?.s2?.account?.unr,
    },
    chat: {
      onEvent: (fn) => { chatHooks.push(fn); return () => { const i = chatHooks.indexOf(fn); if (i >= 0) chatHooks.splice(i, 1); }; },
      emit: (ev, data) => { for (const fn of [...chatHooks]) fn(ev, data); },
    },
    year: {
      onEvent: (fn) => { yearHooks.push(fn); return () => { const i = yearHooks.indexOf(fn); if (i >= 0) yearHooks.splice(i, 1); }; },
      emit: (ev, data) => { for (const fn of [...yearHooks]) fn(ev, data); },
    },
    joinReal({ ip = '203.0.113.10', account = null, unr = false, created = 0 } = {}) {
      const id = nextId++;
      const conn = {
        id,
        ownerNonce: `n${id}`,
        ip,
        account: account ? { id: account, pid: account } : null,
        meta: account ? { s2: { account: { pid: account, unr } } } : {},
        closeReason: null,
        closing: false,
        closed: false,
      };
      if (account) hub.chat.emit('auth', { conn, pid: account, unr, created });
      conns.set(id, conn);
      for (const fn of [...joinHooks]) fn(conn);
      return conn;
    },
    leaveReal(conn, reason = 'peer_1000') {
      conn.closeReason = reason;
      conn.closing = true;
      conn.closed = true;
      conns.delete(conn.id);
      for (const fn of [...leaveHooks]) fn(conn);
    },
    addBot() {
      const id = 10_000 + nextId++;
      const bot = { id, name: `Bot ${id}` };
      bots.set(id, bot);
      return bot;
    },
  };
  return hub;
}

test('STATS_ENABLED off creates no files, no directory, and no table', (t) => {
  const dir = makeTempDir(t);
  const hub = makeMockHub(Date.UTC(2026, 5, 15, 19, 0, 0));

  assert.equal(isStatsEnabled({}), false);
  assert.equal(isStatsEnabled({ STATS_ENABLED: '0' }), false);
  assert.equal(attachStats(hub, { DATA_DIR: dir }), null);
  assert.equal(attachStats(hub, { DATA_DIR: dir, STATS_ENABLED: '0' }), null);

  assert.equal(existsSync(join(dir, 'stats.sqlite')), false);
  assert.equal(existsSync(join(dir, 'stats')), false);
  assert.equal(existsSync(join(dir, 'stats', 'latest.json')), false);

  // CLI on an empty DATA_DIR also creates nothing and prints a friendly message
  const lines = [];
  const code = runCli(['stats'], { env: { DATA_DIR: dir }, out: (l) => lines.push(l) });
  assert.equal(code, 0);
  assert.match(lines.join('\n'), /no stats recorded yet/i);
  assert.equal(existsSync(join(dir, 'stats.sqlite')), false);
  assert.equal(existsSync(join(dir, 'chat.sqlite')), false);
});

test('bots excluded, visitor dedupe within a day (IPv4 / mapped / IPv6 /64), and tier promotion', (t) => {
  const dir = makeTempDir(t);
  // 2026-06-15 10:00:00 PDT = 2026-06-15T17:00:00Z
  const hub = makeMockHub(Date.UTC(2026, 5, 15, 17, 0, 0));
  const stats = attachStats(hub, { DATA_DIR: dir, STATS_ENABLED: '1' }, { flushIntervalMs: 0, latestIntervalMs: 0 });
  t.after(() => stats.close());

  // Add 15 ambient bots: must NOT affect any counter or peak concurrency
  for (let i = 0; i < 15; i++) hub.addBot();

  // Same visitor reconnects 3 times with IPv4 + IPv4-mapped IPv6 spelling -> deduped to 1
  const v1a = hub.joinReal({ ip: '198.51.100.7' });
  hub.advance(60_000);
  hub.leaveReal(v1a);
  const v1b = hub.joinReal({ ip: '::ffff:198.51.100.7' });
  hub.advance(60_000);
  hub.leaveReal(v1b);
  const v1c = hub.joinReal({ ip: '::FFFF:c633:6407' });
  hub.leaveReal(v1c);

  // Two IPv6 addresses in the same /64 -> deduped to 1 visitor
  const v6a = hub.joinReal({ ip: '2001:db8:abcd:1234::1' });
  hub.leaveReal(v6a);
  const v6b = hub.joinReal({ ip: '2001:db8:abcd:1234::9999' });
  hub.leaveReal(v6b);

  // Solo visitor who upgrades mid-session -> student -> UNR-verified (counted once, as UNR-verified)
  const up = hub.joinReal({ ip: '203.0.113.55' });
  up.account = { id: 'ACCT_UNR_001', pid: 'ACCT_UNR_001' };
  hub.chat.emit('auth', { conn: up, pid: 'ACCT_UNR_001', unr: false, created: hub.now() });
  hub.chat.emit('account_new', { unr: false });
  let snap = stats.snapshot();
  assert.equal(snap.visitors, 2);
  assert.equal(snap.students, 1);
  assert.equal(snap.unrVerified, 0);
  assert.equal(snap.distinctPlayers, 3);

  up.meta = { s2: { account: { pid: 'ACCT_UNR_001', unr: true } } };
  hub.chat.emit('unr_verified', { conn: up, pid: 'ACCT_UNR_001' });
  hub.leaveReal(up);

  // Campus NAT: one pure visitor + one student sharing the exact same IP -> both counted (1 visitor + 1 student)
  const natVisitor = hub.joinReal({ ip: '192.0.2.88' });
  const natStudent = hub.joinReal({ ip: '192.0.2.88' });
  natStudent.account = { id: 'ACCT_STU_002', pid: 'ACCT_STU_002' };
  hub.chat.emit('auth', { conn: natStudent, pid: 'ACCT_STU_002', unr: false, created: hub.now() });
  hub.leaveReal(natVisitor);
  hub.leaveReal(natStudent);

  snap = stats.snapshot();
  assert.equal(snap.day, '2026-06-15');
  assert.equal(snap.visitors, 3, '2 standalone visitors + 1 campus NAT visitor');
  assert.equal(snap.students, 1, '1 non-UNR student');
  assert.equal(snap.unrVerified, 1, '1 UNR-verified student');
  assert.equal(snap.distinctPlayers, 5, 'visitors + students + unrVerified = 5 (0 bots)');
  assert.equal(snap.peakConcurrent, 2, 'max real concurrent was 2 (15 bots excluded)');
  assert.equal(snap.peakHour, 10, '10:00 PDT');
  assert.equal(snap.playMinutes, 2);
});

test('peak concurrency tracks max real players and earliest Reno hour it occurred', (t) => {
  const dir = makeTempDir(t);
  // 2026-07-04 09:00 PDT = 2026-07-04T16:00:00Z
  const hub = makeMockHub(Date.UTC(2026, 6, 4, 16, 0, 0));
  const stats = attachStats(hub, { DATA_DIR: dir, STATS_ENABLED: '1' }, { flushIntervalMs: 0, latestIntervalMs: 0 });
  t.after(() => stats.close());

  for (let i = 0; i < 10; i++) hub.addBot();

  // Hour 9: 2 real players
  const a = hub.joinReal({ ip: '203.0.113.1' });
  const b = hub.joinReal({ ip: '203.0.113.2' });
  assert.equal(stats.snapshot().peakConcurrent, 2);
  assert.equal(stats.snapshot().peakHour, 9);

  // Hour 14: 4 real players (new peak!)
  hub.advance(5 * 3_600_000);
  const c = hub.joinReal({ ip: '203.0.113.3' });
  const d = hub.joinReal({ ip: '203.0.113.4' });
  assert.equal(stats.snapshot().peakConcurrent, 4);
  assert.equal(stats.snapshot().peakHour, 14);

  // Drop down to 2, then hit 4 again at Hour 18 -> peakHour stays 14 (first peak)
  hub.leaveReal(c);
  hub.leaveReal(d);
  hub.advance(4 * 3_600_000);
  const e = hub.joinReal({ ip: '203.0.113.5' });
  const f = hub.joinReal({ ip: '203.0.113.6' });
  assert.equal(stats.snapshot().peakConcurrent, 4);
  assert.equal(stats.snapshot().peakHour, 14);

  // 5th player at Hour 18 -> new peak 5 at hour 18
  const g = hub.joinReal({ ip: '203.0.113.7' });
  assert.equal(stats.snapshot().peakConcurrent, 5);
  assert.equal(stats.snapshot().peakHour, 18);

  for (const x of [a, b, e, f, g]) hub.leaveReal(x);
});

test('Reno day rollover across spring-forward DST (23h day) and fall-back DST (25h day)', (t) => {
  const dir = makeTempDir(t);

  // --- Spring-forward: 2026-03-08 (America/Los_Angeles skips 02:00 -> 03:00, 23 hours total) ---
  const springStart = renoDayStart(Date.UTC(2026, 2, 8, 12, 0, 0));
  const springNext = renoNextDayStart('2026-03-08');
  assert.equal((springNext - springStart) / 3_600_000, 23, '2026-03-08 is a 23-hour Reno day');

  // Start at 2026-03-08 01:50 PST (09:50 UTC)
  const hubSpring = makeMockHub(Date.UTC(2026, 2, 8, 9, 50, 0));
  const s1 = attachStats(hubSpring, { DATA_DIR: dir, STATS_ENABLED: '1' }, { flushIntervalMs: 0, latestIntervalMs: 0 });
  const p1 = hubSpring.joinReal({ ip: '198.51.100.1' });
  assert.equal(renoParts(hubSpring.now()).h, 1);

  // Advance 20 min -> 10:10 UTC = 03:10 PDT (02:00 skipped!)
  hubSpring.advance(20 * 60_000);
  assert.equal(renoParts(hubSpring.now()).h, 3);
  const p2 = hubSpring.joinReal({ ip: '198.51.100.2' });
  assert.equal(s1.snapshot().peakConcurrent, 2);
  assert.equal(s1.snapshot().peakHour, 3);
  hubSpring.leaveReal(p1);
  hubSpring.leaveReal(p2);

  // Player joins 15 min before midnight (2026-03-09T06:45Z = 2026-03-08 23:45 PDT) and leaves 10 min after midnight (07:10Z)
  hubSpring.setNow(Date.UTC(2026, 2, 9, 6, 45, 0));
  const crossSpring = hubSpring.joinReal({ ip: '198.51.100.1' }); // same IP as earlier on 2026-03-08 (deduped!)
  assert.equal(s1.snapshot().visitors, 2);

  hubSpring.setNow(Date.UTC(2026, 2, 9, 7, 10, 0)); // 2026-03-09 00:10 PDT
  hubSpring.leaveReal(crossSpring);
  s1.flush();

  const mar8 = s1.store.getDay('2026-03-08');
  const mar9 = s1.store.getDay('2026-03-09');
  assert.equal(mar8.distinct_visitors, 2);
  assert.equal(mar8.play_ms, (20 + 15) * 60_000, '20 min earlier + 15 min before midnight');
  assert.equal(mar9.distinct_visitors, 1, 'same visitor IP counted fresh on 2026-03-09 after salt rotation');
  assert.equal(mar9.peak_concurrent, 1);
  assert.equal(mar9.peak_hour, 0);
  assert.equal(mar9.play_ms, 10 * 60_000, '10 min after midnight');
  s1.close();

  // --- Fall-back: 2026-11-01 (America/Los_Angeles repeats 01:00 -> 01:00, 25 hours total) ---
  const fallStart = renoDayStart(Date.UTC(2026, 10, 1, 12, 0, 0));
  const fallNext = renoNextDayStart('2026-11-01');
  assert.equal((fallNext - fallStart) / 3_600_000, 25, '2026-11-01 is a 25-hour Reno day');

  // 2026-11-01 01:30 PDT = 08:30Z; 1 hour later is 01:30 PST = 09:30Z (still 2026-11-01, NO rollover!)
  const hubFall = makeMockHub(Date.UTC(2026, 10, 1, 8, 30, 0));
  const s2 = attachStats(hubFall, { DATA_DIR: dir, STATS_ENABLED: '1' }, { flushIntervalMs: 0, latestIntervalMs: 0 });
  const f1 = hubFall.joinReal({ ip: '198.51.100.9' });
  hubFall.setNow(Date.UTC(2026, 10, 1, 9, 30, 0)); // repeated 01:30 hour (PST)
  assert.equal(renoParts(hubFall.now()).day, '2026-11-01');
  assert.equal(renoParts(hubFall.now()).h, 1);
  // Same visitor joins again in the repeated hour -> still deduped (same day, same salt)
  const f2 = hubFall.joinReal({ ip: '198.51.100.9' });
  assert.equal(s2.snapshot().visitors, 1);
  hubFall.leaveReal(f1);
  hubFall.leaveReal(f2);

  // At 2026-11-02T07:50Z = 2026-11-01 23:50 PST (NOT rolled over yet!)
  hubFall.setNow(Date.UTC(2026, 10, 2, 7, 50, 0));
  const crossFall = hubFall.joinReal({ ip: '198.51.100.10' });
  assert.equal(s2.snapshot().day, '2026-11-01');

  // At 2026-11-02T08:05Z = 2026-11-02 00:05 PST (rolls over after full 25 hours!)
  hubFall.setNow(Date.UTC(2026, 10, 2, 8, 5, 0));
  hubFall.leaveReal(crossFall);
  s2.flush();

  const nov1 = s2.store.getDay('2026-11-01');
  const nov2 = s2.store.getDay('2026-11-02');
  assert.equal(nov1.distinct_visitors, 2);
  assert.equal(nov1.play_ms, (60 + 10) * 60_000, '60 min earlier + 10 min before midnight');
  assert.equal(nov2.distinct_visitors, 1);
  assert.equal(nov2.play_ms, 5 * 60_000, '5 min after midnight');
  s2.close();
});

test('400-day retention prunes older rows on startup and rollover', (t) => {
  const dir = makeTempDir(t);
  const store = openStatsStore({ env: { DATA_DIR: dir } });
  // Seed rows spanning 405 days back from 2026-12-07
  store.upsertDay({ day: '2025-10-30', distinct_players: 9, updated_at: 1 }); // 403 days old -> pruned
  store.upsertDay({ day: '2025-11-02', distinct_players: 7, updated_at: 1 }); // 400 days old -> pruned (cutoff 2025-11-03 keeps 400 days incl. 2026-12-07)
  store.upsertDay({ day: '2025-11-03', distinct_players: 5, updated_at: 1 }); // 399 days before -> kept (400th day)
  store.upsertDay({ day: '2026-12-06', distinct_players: 3, updated_at: 1 }); // kept
  store.close();

  const hub = makeMockHub(Date.UTC(2026, 11, 7, 20, 0, 0)); // 2026-12-07 12:00 PST
  const stats = attachStats(hub, { DATA_DIR: dir, STATS_ENABLED: '1' }, { flushIntervalMs: 0, latestIntervalMs: 0 });
  assert.equal(stats.store.getDay('2025-10-30'), null);
  assert.equal(stats.store.getDay('2025-11-02'), null);
  assert.equal(stats.store.getDay('2025-11-03')?.distinct_players, 5);
  assert.equal(stats.store.getDay('2026-12-06')?.distinct_players, 3);

  // Roll forward one day -> 2025-11-03 is now outside 400 days and gets pruned
  hub.setNow(Date.UTC(2026, 11, 8, 20, 0, 0));
  stats.flush();
  assert.equal(stats.store.getDay('2025-11-03'), null);
  assert.equal(stats.store.getDay('2026-12-06')?.distinct_players, 3);
  stats.close();
});

test('returning players via account and guest save, without double-counting upgrades', (t) => {
  const dir = makeTempDir(t);
  const day1 = Date.UTC(2026, 5, 10, 18, 0, 0); // 2026-06-10 11:00 PDT
  const day2 = Date.UTC(2026, 5, 11, 18, 0, 0); // 2026-06-11 11:00 PDT
  const hub = makeMockHub(day1);
  const stats = attachStats(hub, { DATA_DIR: dir, STATS_ENABLED: '1' }, { flushIntervalMs: 0, latestIntervalMs: 0 });
  t.after(() => stats.close());

  // Day 1: new account + new guest save (neither is returning on Day 1)
  const a1 = hub.joinReal({ ip: '203.0.113.1', account: 'ACC_DAY1_AAA', unr: true, created: day1 });
  hub.chat.emit('account_new', { unr: true });
  hub.leaveReal(a1);

  const g1 = hub.joinReal({ ip: '203.0.113.2' });
  hub.year.emit('guest_save_new', { conn: g1, holderId: 42 });
  hub.leaveReal(g1);

  let s1 = stats.snapshot();
  assert.equal(s1.newAccountsUnr, 1);
  assert.equal(s1.newGuestSaves, 1);
  assert.equal(s1.returningPlayers, 0);

  // Day 2: ACC_DAY1_AAA returns twice -> counted ONCE as returning
  hub.setNow(day2);
  const a2a = hub.joinReal({ ip: '203.0.113.1', account: 'ACC_DAY1_AAA', unr: true, created: day1 });
  hub.leaveReal(a2a);
  const a2b = hub.joinReal({ ip: '203.0.113.1', account: 'ACC_DAY1_AAA', unr: true, created: day1 });
  hub.leaveReal(a2b);

  // Day 2: returning guest 42 joins AND signs into returning account ACC_DAY1_BBB -> counted ONCE (not twice!)
  const g2 = hub.joinReal({ ip: '203.0.113.2' });
  hub.year.emit('guest_holder_attached', { conn: g2, holderId: 42, created: day1 });
  g2.account = { id: 'ACC_DAY1_BBB', pid: 'ACC_DAY1_BBB' };
  hub.chat.emit('auth', { conn: g2, pid: 'ACC_DAY1_BBB', unr: false, created: day1 });
  hub.leaveReal(g2);

  // Day 2: ACC_DAY1_BBB reconnects later -> still NOT double-counted
  const b2 = hub.joinReal({ ip: '203.0.113.2', account: 'ACC_DAY1_BBB', unr: false, created: day1 });
  hub.leaveReal(b2);

  const s2 = stats.snapshot();
  assert.equal(s2.day, '2026-06-11');
  assert.equal(s2.returningPlayers, 2, 'ACC_DAY1_AAA + (guest 42 -> ACC_DAY1_BBB) = 2 returning');
  assert.equal(s2.unrVerified, 1);
  assert.equal(s2.students, 1);
  assert.equal(s2.visitors, 0);
  assert.equal(s2.distinctPlayers, 2);
});

test('real WebSocket integration: session minutes on normal close, abrupt terminate, session_replaced, chat/PM, year, privacy, latest.json, and CLI (running + stopped)', async (t) => {
  const dir = makeTempDir(t, 'stats-e2e-');
  let clock = Date.UTC(2026, 7, 20, 19, 0, 0); // 2026-08-20 12:00:00 PDT
  const now = () => clock;

  const fullEnv = {
    DATA_DIR: dir,
    CHAT_ENABLED: '1',
    PM_ENABLED: '1',
    AUTH_DEV_ECHO: '1',
    OPEN_SIGNUP: '1',
    ONBOARD_ENABLED: '1',
    VERIFIED_BADGE: '1',
    STUDENT_GATE: '1',
    YEAR_ENABLED: '1',
    NO_DAILY_CAP: '1',
    STATS_ENABLED: '1',
    AMBIENT_WEATHER: '0',
  };

  const srv = await startServer(
    t,
    { env: fullEnv, chatEnabled: true, pmEnabled: true, onboardEnabled: true, statsEnabled: true },
    { chatModule: CHAT, huntModule: false, now },
  );
  const year = attachYear(srv.hub, fullEnv, { now, classDurationMs: 100, classCooldownMs: 0, classGames: false });
  t.after(() => year.close());
  const stats = attachStats(srv.hub, fullEnv, { now, flushIntervalMs: 0, latestIntervalMs: 0 });
  t.after(() => stats.close());

  // Add an ambient bot and emit an ambient chat line: must NOT count in players, peak, or human chat
  const bot = srv.hub.addAmbient({ look: LOOK });
  assert.ok(bot);
  bot.pid = 'AMBIENT_BOT1';
  srv.hub.chat.attachAmbient({ sim: { isAmbient: (id) => id === bot.id, get: (id) => (id === bot.id ? bot : null) } });

  const connect = async (extra = {}) => {
    const c = client(srv, { hello: false });
    await c.open;
    c.send({ t: 'hello', v: 1, look: LOOK, ...extra });
    c.w = await c.type('welcome');
    return c;
  };
  const signIn = async (c, email) => {
    c.send({ t: 'auth_start', ...TERMS, email });
    const st = await c.next((f) => f.t === 'auth' && f.state === 'code_sent');
    c.send({ t: 'auth_code', ...TERMS, email, code: st.code });
    return c.next((f) => f.t === 'auth' && f.state === 'signed_in');
  };
  const walkTo = async (c, x, z, seqBase) => {
    const startX = x - 10;
    const hadPos = !!srv.hub.conns.get(c.w.id)?.mv?.pos;
    c.send({ t: 'tp', to: [startX, z] });
    await until(() => {
      const e = srv.hub.conns.get(c.w.id);
      return e && e.mv?.tp && Math.hypot(e.mv.tp.x - startX, e.mv.tp.z - z) < 0.25;
    }, 3000);
    c.send({ t: 's', p: [startX, 0, z, 0, 0, 4], seq: seqBase });
    await until(() => {
      const e = srv.hub.conns.get(c.w.id);
      return e && e.ready && (!hadPos || !e.mv?.tp) && Math.hypot(e.pos.x - startX, e.pos.z - z) < 0.25;
    }, 3000);
    srv.hub.tickOnce();
    for (let i = 1; i <= 5; i++) {
      clock += 400;
      const nx = startX + i * 2;
      c.send({ t: 's', p: [nx, 0, z, 0, 3.6, 4], seq: seqBase + i });
      await until(() => {
        const cur = srv.hub.conns.get(c.w.id);
        return cur?.ready && Math.hypot(cur.pos.x - nx, cur.pos.z - z) < 0.25;
      }, 3000);
      srv.hub.tickOnce();
    }
  };

  // 1) Non-UNR student joins, signs in, stays 2 minutes, then gets replaced by Tab 2 (session_replaced)
  const tab1 = await connect({ tabId: 'tab-a' });
  const a1 = await signIn(tab1, 'student.one@gmail.com');
  clock += 120_000; // +2 min on tab1

  const tab2 = await connect({ auth: a1.token, tabId: 'tab-b' });
  await tab2.next((f) => f.t === 'auth' && f.state === 'signed_in');
  await tab1.next((f) => f.t === 'session_replaced');
  assert.equal(await tab1.closedP, 4001);

  // 2) Same-tab reconnect on tab2 should NOT increment session_replaced
  clock += 30_000; // +0.5 min on tab2
  const tab2b = await connect({ auth: a1.token, tabId: 'tab-b' });
  await tab2b.next((f) => f.t === 'auth' && f.state === 'signed_in');
  await until(() => srv.hub.conns.size === 1, 2000);

  // 3) UNR-verified student joins, chats, sends PM, starts/finishes a class, completes a quest, then abruptly terminates!
  const unrConn = await connect({ tabId: 'unr-tab' });
  const a2 = await signIn(unrConn, 'wolfpack.test@unr.edu');
  assert.equal(a2.account.unr, true);

  // Ambient bot chat line (must NOT count as human chat!)
  srv.hub.chat.ambientLine(bot, 'campus', 'Ambient bot chatter line');

  // Human campus chat + human PM
  const SECRET_CHAT_TEXT = 'TOPSECRET_MESSAGE_CONTENT_XYZ';
  unrConn.send({ t: 'chat', ch: 'campus', text: SECRET_CHAT_TEXT });
  await unrConn.next((f) => f.t === 'chat' && f.text === SECRET_CHAT_TEXT);
  unrConn.send({ t: 'pm', to: a1.account.pid, text: 'PRIVATE_PM_BODY_XYZ' });
  await tab2b.next((f) => f.t === 'pm' && f.text === 'PRIVATE_PM_BODY_XYZ');

  // Guest visitor joins and gets a year guest save
  const guest = await connect({ tabId: 'guest-tab' });
  guest.send({ t: 'year_hello' });
  await guest.next((f) => f.t === 'year_state');

  // UNR student walks to John Mackay statue and claims nevadafit quest deed (+ duplicate claim ignored)
  const statue = year.campus.placeByName.get('john mackay');
  assert.ok(statue, 'john mackay place exists');
  await walkTo(unrConn, statue.x, statue.z, 1);
  unrConn.send({ t: 'year_quest', id: 'nevadafit' });
  await unrConn.next((f) => f.t === 'year_reward' && f.id === 'nevadafit', 3000);
  unrConn.send({ t: 'year_quest', id: 'nevadafit' }); // duplicate: must NOT increment questDeeds again

  // UNR student walks to CSE department, starts and completes 1 class, then starts a 2nd and disconnects (unfinished)
  const cse = year.campus.departments.get('cse');
  assert.ok(cse, 'cse department exists');
  clock += 10_000; // clear teleport cooldown
  await walkTo(unrConn, cse.x, cse.z, 20);
  unrConn.send({ t: 'year_class_start', deptId: 'cse', gameCapable: false });
  await unrConn.next((f) => f.t === 'year_class' && f.state === 'started', 3000);
  clock += 200;
  srv.hub.tickOnce();
  await unrConn.next((f) => f.t === 'year_class' && f.state === 'completed', 3000);

  // Start a second class session, then ABRUPTLY terminate socket before it finishes (classesStarted=2, classesFinished=1)
  unrConn.frames.length = 0;
  unrConn.send({ t: 'year_class_start', deptId: 'cse', gameCapable: false });
  await unrConn.next((f) => f.t === 'year_class' && f.state === 'started', 3000);

  // Advance 90s then ABRUPTLY terminate unrConn socket (simulates network drop / crash)
  // The hub's real 1000/TICK_HZ timer must not run between the clock jump and the server seeing the dropped socket:
  // a tick in that gap sees the 100 ms class as over and finishes it (classesFinished 2). Ticks here are tickOnce().
  clearInterval(srv.hub._tickTimer);
  clock += 90_000;
  unrConn.ws.terminate();
  await until(() => !srv.hub.conns.has(unrConn.w.id), 3000);

  // Close guest and tab2b normally after another 30s
  clock += 30_000;
  await guest.close();
  await tab2b.close();
  await until(() => srv.hub.conns.size === 0, 3000);

  // Flush and write latest.json while server is RUNNING
  const latestPayload = stats.writeLatest(clock);
  assert.ok(latestPayload);
  const latestPath = join(dir, 'stats', 'latest.json');
  assert.equal(existsSync(latestPath), true);
  assert.equal(statSync(latestPath).mode & 0o777, 0o600);

  const snap = stats.snapshot(clock);
  assert.equal(snap.day, '2026-08-20');
  assert.equal(snap.newAccountsNonUnr, 1);
  assert.equal(snap.newAccountsUnr, 1);
  assert.equal(snap.newGuestSaves, 1);
  assert.equal(snap.students, 1);
  assert.equal(snap.unrVerified, 1);
  assert.equal(snap.visitors, 1);
  assert.equal(snap.distinctPlayers, 3);
  assert.equal(snap.peakConcurrent, 3, 'tab2b + unrConn + guest simultaneously (ambient bot excluded)');
  assert.equal(snap.peakHour, 12);
  assert.equal(snap.chatMessages, 1, 'human chat counted, ambient bot chat excluded');
  assert.equal(snap.pmMessages, 1);
  assert.equal(snap.sessionReplaced, 1, 'tab1 replaced by tab2, same-tab reconnect not counted');
  assert.equal(snap.classesStarted, 2, '2 classes started (1 finished + 1 interrupted by abrupt close)');
  assert.equal(snap.classesFinished, 1, 'only 1 class completed');
  assert.equal(snap.questDeeds, 1, 'nevadafit claimed once (duplicate ignored)');
  assert.ok(snap.playMinutes >= 6, `expected >= 6 total play minutes across sessions (got ${snap.playMinutes})`);

  // --- CLI while server is RUNNING ---
  const runLines = [];
  assert.equal(runCli(['stats', '--days', '7'], { env: { DATA_DIR: dir }, out: (l) => runLines.push(l) }), 0);
  const tableText = runLines.join('\n');
  assert.match(tableText, /2026-08-20/);
  assert.match(tableText, /TOTAL/);

  const runJson = [];
  assert.equal(runCli(['stats', '--days', '7', '--json'], { env: { DATA_DIR: dir }, out: (l) => runJson.push(l) }), 0);
  const parsed = JSON.parse(runJson.join('\n'));
  assert.equal(parsed.tz, 'America/Los_Angeles');
  assert.equal(parsed.days.length, 1);
  assert.equal(parsed.days[0].sessionReplaced, 1);
  assert.equal(parsed.days[0].chatMessages, 1);
  assert.equal(parsed.days[0].pmMessages, 1);

  // Invalid CLI flags fail cleanly with exit code 2
  const errLines = [];
  assert.equal(runCli(['stats', '--days', '0'], { env: { DATA_DIR: dir }, out: (l) => errLines.push(l) }), 2);
  assert.equal(runCli(['stats', '--days', '999'], { env: { DATA_DIR: dir }, out: (l) => errLines.push(l) }), 2);
  assert.equal(runCli(['stats', '--bogus'], { env: { DATA_DIR: dir }, out: (l) => errLines.push(l) }), 2);

  // --- Stop server and verify CLI still works when STOPPED ---
  await srv.stop();
  stats.close();

  const stoppedJson = [];
  assert.equal(runCli(['stats', '--json'], { env: { DATA_DIR: dir }, out: (l) => stoppedJson.push(l) }), 0);
  const parsedStopped = JSON.parse(stoppedJson.join('\n'));
  assert.equal(parsedStopped.days.length, 1);
  assert.equal(parsedStopped.days[0].distinctPlayers, 3);
  assert.equal(parsedStopped.days[0].sessionReplaced, 1);

  // --- Privacy audit: zero PII or chat content in stats.sqlite schema or latest.json ---
  const latestRaw = readFileSync(latestPath, 'utf8');
  const dbRaw = readFileSync(join(dir, 'stats.sqlite')).toString('latin1');
  for (const forbidden of [
    '127.0.0.1',
    'student.one@gmail.com',
    'wolfpack.test@unr.edu',
    a1.account.pid,
    a2.account.pid,
    a1.account.name,
    a2.account.name,
    SECRET_CHAT_TEXT,
    'PRIVATE_PM_BODY_XYZ',
  ]) {
    assert.equal(latestRaw.includes(forbidden), false, `latest.json must not contain "${forbidden}"`);
    assert.equal(dbRaw.includes(forbidden), false, `stats.sqlite must not contain "${forbidden}"`);
  }

  const ro = openStatsStore({ env: { DATA_DIR: dir }, readOnly: true });
  try {
    const cols = ro.db.prepare('PRAGMA table_info(stats_daily)').all().map((r) => r.name);
    assert.ok(!cols.some((c) => /ip|email|name|pid|token|text|content/i.test(c)), `unexpected column in ${cols.join(',')}`);
  } finally {
    ro.close();
  }
});

test('regression: guest upgrade into an already-seen returning account does not double-count returningPlayers', (t) => {
  const dir = makeTempDir(t);
  const day1 = Date.UTC(2026, 5, 10, 18, 0, 0);
  const day2 = Date.UTC(2026, 5, 11, 18, 0, 0);
  const hub = makeMockHub(day2);
  const stats = attachStats(hub, { DATA_DIR: dir, STATS_ENABLED: '1' }, { flushIntervalMs: 0, latestIntervalMs: 0 });
  t.after(() => stats.close());

  // Returning account visits and leaves first
  const a1 = hub.joinReal({ ip: '203.0.113.50', account: 'RET_ACC_0001', unr: false, created: day1 });
  hub.leaveReal(a1);
  let snap = stats.snapshot();
  assert.equal(snap.distinctPlayers, 1);
  assert.equal(snap.returningPlayers, 1);

  // Returning guest then joins and signs into that exact same returning account
  const g1 = hub.joinReal({ ip: '203.0.113.50' });
  hub.year.emit('guest_holder_attached', { conn: g1, holderId: 77, created: day1 });
  g1.account = { id: 'RET_ACC_0001', pid: 'RET_ACC_0001' };
  hub.chat.emit('auth', { conn: g1, pid: 'RET_ACC_0001', unr: false, created: day1 });
  hub.leaveReal(g1);

  snap = stats.snapshot();
  assert.equal(snap.distinctPlayers, 1, 'guest promoted into already-seen account');
  assert.equal(snap.students, 1);
  assert.equal(snap.visitors, 0);
  assert.equal(snap.returningPlayers, 1, 'returningPlayers must not double-count when guest merges into returning account');
});

test('regression: WAL writer lock across Reno midnight fails fast (waits for no lock) and preserves prior-day and new-day counts after lock release', async (t) => {
  const { DatabaseSync } = await import('node:sqlite');
  const dir = makeTempDir(t);
  // Start 5 seconds before Reno midnight: 2026-06-15 23:59:55 PDT = 2026-06-16T06:59:55Z
  const hub = makeMockHub(Date.UTC(2026, 5, 16, 6, 59, 55));
  const stats = attachStats(hub, { DATA_DIR: dir, STATS_ENABLED: '1' }, { flushIntervalMs: 0, latestIntervalMs: 0 });
  t.after(() => stats.close());

  // Hold a write lock on stats.sqlite from a second connection across Reno midnight
  const locker = new DatabaseSync(join(dir, 'stats.sqlite'));
  t.after(() => { try { locker.exec('ROLLBACK'); } catch {} locker.close(); });
  locker.exec('BEGIN IMMEDIATE');

  // Visitor joins 5s before midnight and stays 5s after midnight (2026-06-16 00:00:05 PDT)
  const c = hub.joinReal({ ip: '198.51.100.42' });
  hub.advance(10_000);
  hub.leaveReal(c);

  // fails fast: the writer never waits for the lock (busy_timeout 0, read off the store's own connection, exact
  // whatever the machine's load), so a single BEGIN IMMEDIATE gives up at once, well under the 100 ms tick budget
  assert.equal(stats.store.db.prepare('PRAGMA busy_timeout').get().timeout, 0, 'the writer waits for no lock');
  const t0 = performance.now();
  stats.flush();
  const elapsed = performance.now() - t0;
  // and no wait of its own (a retry or sleep loop): measured in real time, so the bound is wide. It was 50 ms, and a
  // flush that does not wait took 274 ms at load 90 on 16 cores; a busy wait inside SQLite is caught exactly above
  assert.ok(elapsed < 1000, `flush under external WAL lock across midnight took ${elapsed.toFixed(1)} ms (expected < 1000 ms)`);

  // Release lock and flush again: BOTH prior day and new day must persist with exact counts!
  locker.exec('ROLLBACK');
  stats.flush();
  const prev = stats.store.getDay('2026-06-15');
  const next = stats.store.getDay('2026-06-16');
  assert.equal(prev?.distinct_visitors, 1, 'prior-day visitor count preserved across locked midnight rollover');
  assert.equal(prev?.play_ms, 5_000, 'prior-day play_ms preserved across locked midnight rollover');
  assert.equal(next?.distinct_visitors, 1, 'new-day visitor count persisted');
  assert.equal(next?.play_ms, 5_000, 'new-day play_ms persisted');
});

test('regression: authenticated reconnect triggers zero stats-originated SQLite reads, and midnight abrupt disconnect preserves student tier + returning count', async (t) => {
  const dir = makeTempDir(t, 'stats-midnight-');
  // 2026-08-20 23:59:55 PDT = 2026-08-21T06:59:55Z
  let clock = Date.UTC(2026, 7, 21, 6, 59, 55);
  const now = () => clock;

  const fullEnv = {
    DATA_DIR: dir,
    CHAT_ENABLED: '1',
    AUTH_DEV_ECHO: '1',
    OPEN_SIGNUP: '1',
    ONBOARD_ENABLED: '1',
    STATS_ENABLED: '1',
    AMBIENT_WEATHER: '0',
  };

  const srv = await startServer(
    t,
    { env: fullEnv, chatEnabled: true, onboardEnabled: true, statsEnabled: true },
    { chatModule: CHAT, huntModule: false, now },
  );
  const stats = attachStats(srv.hub, fullEnv, { now, flushIntervalMs: 0, latestIntervalMs: 0 });
  t.after(() => stats.close());

  const connect = async (extra = {}) => {
    const c = client(srv, { hello: false });
    await c.open;
    c.send({ t: 'hello', v: 1, look: LOOK, ...extra });
    c.w = await c.type('welcome');
    return c;
  };

  // Sign in at 23:59:55 PDT (Day 1 = 2026-08-20)
  const c1 = await connect({ tabId: 'mid-1' });
  c1.send({ t: 'auth_start', ...TERMS, email: 'midnight.student@gmail.com' });
  const st = await c1.next((f) => f.t === 'auth' && f.state === 'code_sent');
  c1.send({ t: 'auth_code', ...TERMS, email: 'midnight.student@gmail.com', code: st.code });
  const auth = await c1.next((f) => f.t === 'auth' && f.state === 'signed_in');
  // Align chat store's account creation timestamp with the injected test clock (createChat uses Date.now())
  srv.hub.chat._internals.store.db.prepare('UPDATE accounts SET created = ? WHERE pid = ?').run(clock, auth.account.pid);

  // Verify authenticated reconnect does NOT cause stats to call accByPid.get()
  let statsAccLookups = 0;
  const origIsUnr = srv.hub.auth.isUnr;
  srv.hub.auth.isUnr = (...args) => { statsAccLookups++; return origIsUnr(...args); };
  const c2 = await connect({ auth: auth.token, tabId: 'mid-1' });
  await c2.next((f) => f.t === 'auth' && f.state === 'signed_in');
  await until(() => srv.hub.conns.size === 1, 2000);
  srv.hub.auth.isUnr = origIsUnr;
  assert.equal(statsAccLookups, 0, 'stats onJoin must use auth event tier instead of querying hub.auth.isUnr / SQLite');

  // Advance clock across Reno midnight to 2026-08-21 00:00:05 PDT (10s later) BEFORE any flush, then abruptly disconnect
  clock = Date.UTC(2026, 7, 21, 7, 0, 5);
  c2.ws.terminate();
  await until(() => srv.hub.conns.size === 0, 3000);
  stats.flush(clock);

  const day1 = stats.store.getDay('2026-08-20');
  const day2 = stats.store.getDay('2026-08-21');
  assert.equal(day1.distinct_students, 1);
  assert.equal(day1.distinct_visitors, 0);
  assert.equal(day2.distinct_students, 1, 'disconnect after midnight must preserve student tier even after chat.onLeave clears conn.account');
  assert.equal(day2.distinct_visitors, 0);
  assert.equal(day2.returning_players, 1, 'account created on 2026-08-20 counts as returning on 2026-08-21');
  assert.equal(day1.play_ms, 5_000, '5s before midnight');
  assert.equal(day2.play_ms, 5_000, '5s after midnight');
});

test('ECON ledger aggregates: Wolf Bucks minted/spent and chests opened synced incrementally without double-counting, and cli supports both econ + stats', async (t) => {
  const { openYearStore } = await import('../year/store.js');
  const { openEconStore } = await import('../econ/store.js');
  const dir = makeTempDir(t, 'stats-econ-');
  const day1Ms = Date.UTC(2026, 8, 10, 19, 0, 0); // 2026-09-10 12:00 PDT
  const prevDayMs = Date.UTC(2026, 8, 9, 19, 0, 0); // 2026-09-09 12:00 PDT (before stats enabled)

  const yearStore = openYearStore({ env: { DATA_DIR: dir }, now: () => day1Ms });
  t.after(() => yearStore.close());
  const econStore = openEconStore({ yearStore, now: () => day1Ms });
  const h1 = yearStore.account('ECON_PID_001');
  const h2 = yearStore.account('ECON_PID_002');
  const db = yearStore.db;

  // Historical row from earlier day (before STATS_ENABLED=1 first boot): must NOT be backfilled
  db.prepare(`INSERT INTO econ_ledger (holder, at, kind, silver_delta) VALUES (?, ?, 'welcome', 999)`).run(h1.id, prevDayMs);

  // Today's ECON ledger activity:
  // +150 minted (welcome + task_reward), -40 spent (store_buy), 2 chests opened (plus positive drop rows ignored),
  // plus transfer rows (buy/sale/merge_in/merge_out) that must NOT inflate minted or spent!
  db.prepare(`INSERT INTO econ_ledger (holder, at, kind, silver_delta) VALUES (?, ?, 'welcome', 100)`).run(h1.id, day1Ms);
  db.prepare(`INSERT INTO econ_ledger (holder, at, kind, silver_delta) VALUES (?, ?, 'task_reward', 50)`).run(h1.id, day1Ms + 1000);
  db.prepare(`INSERT INTO econ_ledger (holder, at, kind, silver_delta) VALUES (?, ?, 'store_buy', -40)`).run(h1.id, day1Ms + 2000);
  db.prepare(`INSERT INTO econ_ledger (holder, at, kind, silver_delta) VALUES (?, ?, 'buy', -25)`).run(h1.id, day1Ms + 3000);
  db.prepare(`INSERT INTO econ_ledger (holder, at, kind, silver_delta) VALUES (?, ?, 'sale', 25)`).run(h2.id, day1Ms + 3000);
  db.prepare(`INSERT INTO econ_ledger (holder, at, kind, silver_delta) VALUES (?, ?, 'merge_out', -60)`).run(h2.id, day1Ms + 4000);
  db.prepare(`INSERT INTO econ_ledger (holder, at, kind, silver_delta) VALUES (?, ?, 'merge_in', 60)`).run(h1.id, day1Ms + 4000);
  // Two chests opened (each writes qty_delta = -1 for the container and positive qty_delta for dropped books/items)
  db.prepare(`INSERT INTO econ_ledger (holder, at, kind, item_kind, qty_delta) VALUES (?, ?, 'chest_open', 'chest.book', -1)`).run(h1.id, day1Ms + 5000);
  db.prepare(`INSERT INTO econ_ledger (holder, at, kind, item_kind, qty_delta) VALUES (?, ?, 'chest_open', 'book.cse', 2)`).run(h1.id, day1Ms + 5000);
  db.prepare(`INSERT INTO econ_ledger (holder, at, kind, item_kind, qty_delta) VALUES (?, ?, 'chest_open', 'box.clothing', -1)`).run(h2.id, day1Ms + 6000);
  db.prepare(`INSERT INTO econ_ledger (holder, at, kind, item_kind, qty_delta) VALUES (?, ?, 'chest_open', 'hat.beanie', 1)`).run(h2.id, day1Ms + 6000);

  const hub = makeMockHub(day1Ms + 10_000);
  hub.year.store = yearStore;
  hub.econ = { store: econStore };

  const stats1 = attachStats(hub, { DATA_DIR: dir, STATS_ENABLED: '1' }, { flushIntervalMs: 0, latestIntervalMs: 0 });
  const snap1 = stats1.snapshot();
  assert.equal(snap1.day, '2026-09-10');
  assert.equal(snap1.wbMinted, 150, 'welcome (100) + task_reward (50), excluding buy/sale/merge transfers and prior-day rows');
  assert.equal(snap1.wbSpent, 40, 'store_buy (-40), excluding buy/merge_out transfers');
  assert.equal(snap1.chestsOpened, 2, '2 chest_open container rows (positive drop rows excluded)');
  assert.equal(stats1.store.getDay('2026-09-09'), null, 'pre-stats prior-day ledger row not backfilled');
  stats1.close();

  // Simulate server restart + additional ECON activity: watermark must prevent double-counting!
  db.prepare(`INSERT INTO econ_ledger (holder, at, kind, silver_delta) VALUES (?, ?, 'course_reward', 75)`).run(h1.id, day1Ms + 20_000);
  db.prepare(`INSERT INTO econ_ledger (holder, at, kind, silver_delta) VALUES (?, ?, 'page_buy', -30)`).run(h1.id, day1Ms + 21_000);
  db.prepare(`INSERT INTO econ_ledger (holder, at, kind, item_kind, qty_delta) VALUES (?, ?, 'chest_open', 'chest.book', -1)`).run(h1.id, day1Ms + 22_000);

  const stats2 = attachStats(hub, { DATA_DIR: dir, STATS_ENABLED: '1' }, { flushIntervalMs: 0, latestIntervalMs: 0 });
  const snap2 = stats2.snapshot();
  assert.equal(snap2.wbMinted, 225, '150 + 75 without double-counting across restart');
  assert.equal(snap2.wbSpent, 70, '40 + 30 without double-counting across restart');
  assert.equal(snap2.chestsOpened, 3, '2 + 1 without double-counting across restart');
  stats2.close();

  // Verify CLI supports BOTH `stats` and `econ report` on the same DATA_DIR
  const statsOut = [];
  assert.equal(runCli(['stats', '--json'], { env: { DATA_DIR: dir }, out: (l) => statsOut.push(l) }), 0);
  const statsJson = JSON.parse(statsOut.join('\n'));
  assert.equal(statsJson.days[0].wbMinted, 225);
  assert.equal(statsJson.days[0].wbSpent, 70);
  assert.equal(statsJson.days[0].chestsOpened, 3);

  const tableOut = [];
  assert.equal(runCli(['stats'], { env: { DATA_DIR: dir }, out: (l) => tableOut.push(l) }), 0);
  assert.match(tableOut.join('\n'), /225\/70/);

  const econOut = [];
  const econCode = runCli(['econ', 'report', '--days', '7'], { env: { DATA_DIR: dir }, yearStore, out: (l) => econOut.push(l) });
  assert.equal(econCode, 0);
  assert.match(econOut.join('\n'), /Wolf Bucks per Reno day/);
});
