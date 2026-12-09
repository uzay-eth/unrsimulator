// Giant Snow Golem, server side (docs/designs/snow-golem.md sections 2-5): the off switch, the golem_* schema guard,
// the Reno schedule and restart safety, operator spawn requests, anti-AFK HP scaling, the anti-cheat checks on
// golem_hit, shockwaves, the durable per-holder payout with its daily caps, guest and account drops, merge and forget,
// a held economy, the block-list filtered Top 3, the report and the CLI. Real snow, YEAR and economy modules on a small
// stand-in hub with in-memory databases; the clock and the ticks are the test's.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { attachSnow } from '../snow/index.js';
import { SNOW_LIMITS, SNOW_PILES, evalSnowArc, solveBallisticThrow } from '../snow/protocol.js';
import { attachYear } from '../year/index.js';
import { loadYearCampus } from '../year/campus.js';
import { attachEcon } from '../econ/index.js';
import { openYearStore } from '../year/store.js';
import { openEconStore } from '../econ/store.js';
import { run as cli } from '../admin/cli.js';
import {
  GOLEM_CRIT_DAMAGE, GOLEM_DAILY_WB_CAP, GOLEM_HIT_DAMAGE, GOLEM_MIN_DAMAGE, GOLEM_WAVE_RADIUS, GOLEM_WAVE_TELEGRAPH_MS,
  GOLEM_CHEST_KIND, computeGolemMaxHp, golemClosestApproach, golemDayKey, golemRewardNote, renoWallToMs,
} from '../../shared/golem.js';
import { GOLEM_SCHEMA_ID, GOLEM_SCHEMA_OBJECTS, GolemSchemaError, golemSchemaStatus, openGolemStore } from './store.js';
import { golemReport, requestSpawn } from './admin.js';
import { GOLEM_CHAT, MASKED_NAME, PAY_SWEEP_MS, attachGolem, isGolemEnabled, segmentBlocked } from './index.js';

const campus = loadYearCampus();
const T0 = renoWallToMs(2026, 12, 9, 9); // 09:00 Reno: the next scheduled Golem is at 12:00
const PILE = SNOW_PILES.find((p) => p.id === 'quad-north-lawn'); // 9.7 m from the Golem

function scriptRng(script = [], rest = 9999) {
  const f = (n) => { f.calls++; assert.equal(n, 10000); return script.length ? script.shift() : rest; };
  f.calls = 0;
  return f;
}

function chatStub() {
  const blocks = new Set();
  const audits = [];
  return {
    blocks, audits,
    accountStatus: () => 'live', deletedPids: () => [], activeSanction: () => null,
    q: { blockHas: { get: (owner, target) => (blocks.has(`${owner}>${target}`) ? { x: 1 } : undefined) }, blockList: { all: () => [] } },
    audit(actor, what, data) { audits.push({ actor, what, data }); },
    close() {},
  };
}

/**
 * A stand-in hub with real snow, YEAR, economy and Golem modules. opts: { env, golemRng, waveRng, start, golem,
 * buildings, yearStore (a database to reopen) }
 */
function world({ env = { SNOW_GOLEM: '1' }, golemRng = scriptRng(), waveRng = () => 0, start = T0, golem = true, buildings, econ = true, dbFile } = {}) {
  const joins = new Set();
  const ticks = new Set();
  const logs = [];
  let t = start;
  const hub = {
    conns: new Map(), bots: new Map(), stats: { msgsIn: 0, bytesIn: 0, rateDrops: 0 }, now: () => t,
    auth: { canStudy: () => true, onChange: () => () => {}, hasUnrWelcomePending: () => false, redeemUnrWelcome: () => false },
    log: (ev, data) => logs.push({ ev, ...data }),
    onJoin(fn) { joins.add(fn); return () => joins.delete(fn); },
    onTick(fn) { ticks.add(fn); return () => ticks.delete(fn); },
    send(conn, msg) { conn.inbox.push(JSON.parse(JSON.stringify(msg))); return true; }, broadcast() {}, setLook() {},
    entity(id) { return hub.conns.get(id) || hub.bots.get(id) || null; }, isAmbient: () => false,
  };
  const snow = attachSnow(hub, { SNOW_ENABLED: '1' }, { force: true, now: () => t, seasonActive: true, botSeed: 1 });
  const y = attachYear(hub, { YEAR_ENABLED: '1', NO_DAILY_CAP: '1' }, { force: true, dbFile: dbFile || ':memory:', campus, now: () => t });
  const chat = chatStub();
  const e = econ ? attachEcon(hub, { ECON_MARKET: '0', ECON_ENABLED: '1', ECON_BOOK_GATE: '0' }, { chatStore: chat, now: () => t, heldRetryMs: 1e9 }) : null;
  const gOpts = { now: () => t, golemRng, waveRng, chatStore: chat };
  if (buildings) gOpts.buildings = buildings;
  let g = golem ? attachGolem(hub, env, gOpts) : null;
  let n = 0;
  const w = {
    hub, snow, y, e, chat, logs, db: y.store.db,
    get g() { return g; },
    get t() { return t; },
    set t(v) { t = v; },
    spot: () => g.spot(),
    /** time passes with a tick every 100 ms */
    pass(ms) { while (ms > 0) { const step = Math.min(100, ms); t += step; ms -= step; for (const fn of [...ticks]) fn(t); } },
    /** the clock jumps, then one tick */
    jump(to) { t = to; for (const fn of [...ticks]) fn(t); },
    reattach(o = {}) { g?.close(); g = attachGolem(hub, env, { ...gOpts, ...o }); return g; },
    holder: (pid) => Number(y.store.account(pid).id),
    tab(pid, { guestToken = null, id = `tab-${++n}` } = {}) {
      const ws = new EventEmitter(); ws.readyState = 1;
      const hubSaw = [];
      const c = {
        id, ws, inbox: [], hubSaw, account: pid ? { pid, displayName: pid } : null, name: pid || `Guest ${n}`, meta: {}, phase: 'live',
        ready: true, level: 1, mv: {}, pos: { x: PILE.x, y: 18.55, z: PILE.z }, buckets: { '*': { take: () => true } }, known: new Set(),
        lastMsgAt: t, seq: 0, bytesIn: 0,
        onMsg(data) { hubSaw.push(String(data)); },
      };
      ws.on('message', c.onMsg); hub.conns.set(c.id, c); for (const fn of [...joins]) fn(c);
      c.frame = (m) => ws.emit('message', Buffer.from(typeof m === 'string' ? m : JSON.stringify(m)), false);
      c.of = (type) => c.inbox.filter((m) => m.t === type);
      c.last = (type) => c.of(type).at(-1);
      c.frame(guestToken ? { t: 'year_hello', token: guestToken } : { t: 'year_hello' });
      c.frame({ t: 'econ_hello' });
      c.frame({ t: 'snow_opt', on: true, seq: 1 });
      c.frame({ t: 'golem_hello' });
      return c;
    },
    close(c) { c.ws.readyState = 3; hub.conns.delete(c.id); c.ws.emit('close'); },
    /** scoop at the Quad North Drift until carrying n (default 5) */
    gather(c, want = SNOW_LIMITS.maxCarry) {
      for (let k = 0; k < 12 && snow.getCarry(c.id) < want; k++) {
        c.pos = { x: PILE.x, y: 18.55, z: PILE.z };
        c.frame({ t: 'snow_gather', op: 'start', pid: PILE.id });
        w.pass(1300);
        c.frame({ t: 'snow_gather', op: 'done', pid: PILE.id });
        w.pass(1000);
      }
    },
    /** throw one snowball at the Golem from dist m (angle in degrees around it) aimed aimDy above its feet */
    throwAt(c, { dist = 12, angle = 200, aimDy = 1.5, speed = 18, aimOff = [0, 0] } = {}) {
      if (snow.getCarry(c.id) < 1) w.gather(c);
      const S = w.spot();
      const a = (angle * Math.PI) / 180;
      c.pos = { x: S.x + Math.cos(a) * dist, y: S.y, z: S.z + Math.sin(a) * dist };
      const o = [c.pos.x, c.pos.y + SNOW_LIMITS.shoulderHeight, c.pos.z];
      const v = solveBallisticThrow(o, [S.x + aimOff[0], S.y + aimDy, S.z + aimOff[1]], speed);
      const s = ++c.seq;
      const before = snow.getCarry(c.id);
      c.frame({ t: 'snow_throw', s, o, v });
      assert.equal(snow.getCarry(c.id), before - 1, 'the throw was accepted');
      const ca = golemClosestApproach(o, v, S, 0.05, 3.2, SNOW_LIMITS.gravity);
      return { s, o, v, T: ca.tau, ca };
    },
    /** claim that throw's hit after its flight; -> the golem_hit_ack */
    claim(c, th, { waitMs = Math.round(th.T * 1000), p = null, f, extra = {} } = {}) {
      w.pass(waitMs);
      const P = p || evalSnowArc(th.o, th.v, th.T, SNOW_LIMITS.gravity);
      c.frame({ t: 'golem_hit', s: th.s, p: P, ...(f !== undefined ? { f } : {}), ...extra });
      const ack = c.last('golem_hit_ack');
      w.pass(700); // the throw cooldown and the rate buckets
      return ack;
    },
    hit(c, o = {}) { return w.claim(c, w.throwAt(c, o)); },
    /** crown hits by these tabs in turn until the Golem falls */
    defeat(...cs) {
      for (let k = 0; k < 2000 && w.g.phase() === 'active'; k++) {
        const c = cs[k % cs.length];
        const ack = w.hit(c, { aimDy: 5.8 });
        assert.equal(ack.ok, true, JSON.stringify(ack));
      }
      assert.equal(w.g.phase(), 'defeated');
    },
    chatLines: (c) => c.of('sys').map((m) => m.text),
    clean() {
      if (e) assert.deepEqual(e.store.checkInvariants(), [], 'economy invariants');
      assert.deepEqual(g.store.checkGolemInvariants(), [], 'golem invariants');
    },
    end() { g?.close(); e?.close(); y.close(); snow.close(); },
  };
  return w;
}

const row = (w, sql, ...a) => w.db.prepare(sql).get(...a);
const rows = (w, sql, ...a) => w.db.prepare(sql).all(...a);
const settle = () => new Promise((r) => setImmediate(r));

// ---- 1. off switch, schema -----------------------------------------------------------------------------------------

test('off: SNOW_GOLEM unset sends no golem_* frame, creates no table, and leaves snow and the hub untouched', () => {
  assert.equal(isGolemEnabled({}), false);
  assert.equal(isGolemEnabled({ SNOW_GOLEM: '1' }), true);
  assert.equal(isGolemEnabled({ SNOW_GOLEM: '0' }), false);
  const w = world({ env: {} });
  try {
    assert.equal(w.g.on, false);
    assert.equal(w.hub.golem, undefined);
    const c = w.tab('off-1');
    assert.equal(c.inbox.filter((m) => String(m.t).startsWith('golem_')).length, 0, 'no golem frame at all');
    assert.equal(row(w, "SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE 'golem\\_%' ESCAPE '\\'").n, 0, 'no tables');
    c.frame({ t: 'golem_hit', s: 1, p: [1, 1, 1] });
    assert.equal(c.of('golem_hit_ack').length, 0);
    assert.equal(c.hubSaw.filter((s) => s.includes('golem_')).length, 2, 'an off server passes them on like any unknown frame');
    w.gather(c, 1);
    assert.equal(w.snow.getCarry(c.id), 1, 'snowball fights still work');
  } finally { w.end(); }
});

test('on: golem_cfg on join and hello, golem_state, no golem_* frame ever reaches the hub; closed without snow', () => {
  const w = world();
  try {
    assert.equal(w.g.on, true);
    assert.equal(w.hub.golem, w.g);
    const c = w.tab('cfg-1');
    const cfg = c.of('golem_cfg');
    assert.ok(cfg.length >= 2, 'on join and again on hello');
    assert.deepEqual(cfg[0], { t: 'golem_cfg', on: true, v: 1, spot: [137.43, 18.55, 495.51], schedule: [12, 18, 21] });
    assert.deepEqual(c.last('golem_state'), { t: 'golem_state', phase: 'idle', now: w.t });
    c.frame({ t: 'golem_explode' });
    c.frame({ t: 'golem_hello', pad: 'x'.repeat(600) });
    assert.equal(c.hubSaw.filter((s) => s.includes('golem_')).length, 0, 'no golem_* frame reached the hub');
  } finally { w.end(); }

  // attached without snowball fights: closed, and it says so
  const joins = new Set();
  const hub = { conns: new Map(), onJoin(fn) { joins.add(fn); return () => joins.delete(fn); }, onTick() { return () => {}; }, send(c, m) { c.inbox.push(m); return true; }, log() {} };
  const g = attachGolem(hub, { SNOW_GOLEM: '1' }, { world: null, now: () => T0 });
  try {
    assert.equal(g.on, false);
    const c = { id: 1, inbox: [], phase: 'live' };
    for (const fn of joins) fn(c);
    assert.deepEqual(c.inbox, [{ t: 'golem_cfg', on: false, v: 1 }]);
    assert.deepEqual(g.spawnNow(), { ok: false, code: 'golem_off' });
  } finally { g.close(); }
});

test('schema: none creates golem-1, an exact match opens, anything else is refused with nothing written and the Golem closed', () => {
  const year = openYearStore({ file: ':memory:', now: () => T0 });
  assert.equal(golemSchemaStatus(year.db).state, 'none');
  const s = openGolemStore({ yearStore: year });
  assert.equal(s.schemaId, GOLEM_SCHEMA_ID);
  assert.deepEqual(golemSchemaStatus(year.db), { state: 'ok' });
  assert.deepEqual(GOLEM_SCHEMA_OBJECTS, ['table:golem_daily', 'table:golem_damage', 'table:golem_events', 'table:golem_meta', 'table:golem_rewards']);
  assert.equal(year.db.prepare("SELECT v FROM golem_meta WHERE k = 'schema_id'").get().v, 'golem-1');
  openGolemStore({ yearStore: year });

  const y2 = openYearStore({ file: ':memory:', now: () => T0 });
  y2.db.exec('CREATE TABLE golem_extra (x INTEGER)');
  assert.throws(() => openGolemStore({ yearStore: y2 }), GolemSchemaError);
  assert.equal(y2.db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE 'golem%'").get().n, 1, 'nothing written');
  const y3 = openYearStore({ file: ':memory:', now: () => T0 });
  openGolemStore({ yearStore: y3 });
  y3.db.prepare("UPDATE golem_meta SET v = 'golem-0' WHERE k = 'schema_id'").run();
  assert.throws(() => openGolemStore({ yearStore: y3 }), /schema_id golem-0/);
  const y4 = openYearStore({ file: ':memory:', now: () => T0 });
  openGolemStore({ yearStore: y4 });
  y4.db.exec('CREATE INDEX golem_damage_x ON golem_damage(damage)');
  assert.throws(() => openGolemStore({ yearStore: y4 }), GolemSchemaError);

  // a server whose year.sqlite holds something else under golem_*: closed, cfg on: false, no event ever
  const w = world({ golem: false });
  try {
    w.db.exec('CREATE TABLE golem_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID');
    const g = w.reattach();
    assert.equal(g.on, false);
    assert.equal(g.refused, true);
    const c = w.tab('schema-1');
    assert.equal(c.last('golem_cfg').on, false);
    w.jump(renoWallToMs(2026, 12, 9, 12));
    assert.equal(g.phase(), 'idle');
    assert.ok(w.logs.some((l) => l.ev === 'golem_off'));
  } finally { w.end(); }
});

// ---- 2. schedule and restart safety ----------------------------------------------------------------------------------

test('schedule: 10-minute warning with reminders, landing at 12:00 Reno, escape after 8 minutes, never re-run after a restart', () => {
  const w = world();
  try {
    const c = w.tab('sched-1');
    w.jump(renoWallToMs(2026, 12, 9, 11) + 49 * 60_000 + 59_000);
    assert.equal(w.g.phase(), 'idle');
    w.pass(1000); // 11:50:00
    assert.equal(w.g.phase(), 'warning');
    assert.equal(w.g.state().eventId, 'reno-2026-12-09-12');
    assert.deepEqual(w.chatLines(c), [GOLEM_CHAT.warn('10 minutes')]);
    assert.equal(GOLEM_CHAT.warn('10 minutes'), 'A Giant Snow Golem will land on The Quad in 10 minutes! Gather snowballs!');
    const st = c.last('golem_state');
    assert.equal(st.phase, 'warning');
    assert.equal(st.landsAt, renoWallToMs(2026, 12, 9, 12));
    assert.equal(row(w, 'SELECT COUNT(*) AS n FROM golem_events').n, 0, 'no row before it lands');
    w.jump(renoWallToMs(2026, 12, 9, 11) + 55 * 60_000);
    w.jump(renoWallToMs(2026, 12, 9, 11) + 59 * 60_000);
    assert.deepEqual(w.chatLines(c).slice(1), [GOLEM_CHAT.warn('5 minutes'), GOLEM_CHAT.warn('1 minute')]);
    w.jump(renoWallToMs(2026, 12, 9, 12));
    assert.equal(w.g.phase(), 'active');
    assert.equal(w.chatLines(c).at(-1), GOLEM_CHAT.landed);
    const ev = row(w, 'SELECT * FROM golem_events');
    assert.deepEqual({ id: ev.event_id, source: ev.source, day: ev.day_key, outcome: ev.outcome, hp: Number(ev.max_hp) },
      { id: 'reno-2026-12-09-12', source: 'schedule', day: '2026-12-09', outcome: 'active', hp: 300 });
    const act = c.last('golem_state');
    assert.deepEqual({ phase: act.phase, hp: act.hp, maxHp: act.maxHp, players: act.players, myDamage: act.myDamage, minDamage: act.minDamage, pos: act.pos },
      { phase: 'active', hp: 300, maxHp: 300, players: 0, myDamage: 0, minDamage: 30, pos: [137.43, 18.55, 495.51] });
    assert.equal(act.endsAt - act.landsAt, 480_000);
    w.jump(renoWallToMs(2026, 12, 9, 12) + 480_000);
    assert.equal(w.g.phase(), 'escaped');
    assert.equal(w.chatLines(c).at(-1), GOLEM_CHAT.escaped);
    assert.equal(row(w, 'SELECT outcome FROM golem_events').outcome, 'escaped');
    assert.equal(row(w, 'SELECT COUNT(*) AS n FROM golem_damage').n, 0, 'an escape pays nothing');
    w.pass(6000);
    assert.equal(w.g.phase(), 'idle');
    // a restart inside the grace: the slot has a row and never runs again
    w.reattach();
    w.jump(renoWallToMs(2026, 12, 9, 12) + 500_000);
    assert.equal(w.g.phase(), 'idle');
    w.clean();
  } finally { w.end(); }
});

test('schedule: a late start lands at once inside 2 minutes, never after; DST days land at 12:00 local', () => {
  let w = world({ start: renoWallToMs(2026, 12, 9, 12) + 90_000 });
  try {
    w.pass(100);
    assert.equal(w.g.phase(), 'active', 'started 90 s late: lands now');
    assert.equal(w.g.state().eventId, 'reno-2026-12-09-12');
  } finally { w.end(); }
  w = world({ start: renoWallToMs(2026, 12, 9, 12) + 121_000 });
  try {
    w.pass(100);
    assert.equal(w.g.phase(), 'idle', 'past the grace: waits for 18:00');
    w.jump(renoWallToMs(2026, 12, 9, 17) + 50 * 60_000);
    assert.equal(w.g.state().eventId, 'reno-2026-12-09-18');
  } finally { w.end(); }
  w = world({ start: renoWallToMs(2027, 3, 14, 11) + 50 * 60_000 });
  try {
    w.pass(100);
    assert.equal(w.g.phase(), 'warning');
    assert.equal(w.g.state().eventId, 'reno-2027-03-14-12');
    assert.equal(w.g.state().landsAt, Date.UTC(2027, 2, 14, 19, 0, 0), '12:00 PDT');
  } finally { w.end(); }
});

test('restart safety: a leftover active row is aborted at open and does not block spawn-now', () => {
  const w = world({ golem: false });
  try {
    const s = openGolemStore({ yearStore: w.y.store });
    s.insertEvent({ eventId: 'reno-2026-12-09-12', source: 'schedule', dayKey: '2026-12-09', startedAt: T0 - 1000, maxHp: 300 });
    const g = w.reattach();
    const ev = row(w, "SELECT * FROM golem_events WHERE event_id = 'reno-2026-12-09-12'");
    assert.equal(ev.outcome, 'aborted');
    assert.equal(Number(ev.ended_at), T0);
    const r = g.spawnNow({ warnSec: 0 });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(g.phase(), 'active');
    w.jump(renoWallToMs(2026, 12, 9, 12));
    assert.equal(g.state().eventId, r.eventId, 'the scheduled slot waits while the admin event runs');
    w.clean();
  } finally { w.end(); }
});

// ---- 3. spawn-now ------------------------------------------------------------------------------------------------

test('spawn-now: the CLI request lands within 1 s, --warn counts down, expires after 60 s, never fires twice; busy and --force', () => {
  const w = world();
  try {
    const c = w.tab('spawn-1');
    let r = requestSpawn(w.db, { warnSec: 10, by: 'op', at: w.t });
    assert.equal(r.ok, true);
    w.pass(1000);
    assert.equal(w.g.phase(), 'warning');
    const id = w.g.state().eventId;
    assert.match(id, /^admin-\d+-1$/);
    assert.equal(w.chatLines(c).at(-1), GOLEM_CHAT.warn('10 seconds'));
    w.pass(9000);
    assert.equal(w.g.phase(), 'warning');
    w.pass(1000);
    assert.equal(w.g.phase(), 'active');
    assert.equal(row(w, 'SELECT source FROM golem_events WHERE event_id = ?', id).source, 'admin');
    assert.equal(JSON.parse(w.g.store.meta('last_spawn_req_result')).eventId, id);
    // a restart does not run the consumed request again
    w.reattach();
    w.pass(1500);
    assert.equal(row(w, "SELECT COUNT(*) AS n FROM golem_events WHERE source = 'admin'").n, 1);
    // busy: refused without --force; with --force the active one is aborted
    r = requestSpawn(w.db, { warnSec: 0, at: w.t });
    w.pass(1000);
    w.g.spawnNow({ warnSec: 0 }); // the restart aborted the old one: this one is ours
    const live = w.g.state().eventId;
    r = requestSpawn(w.db, { warnSec: 0, at: w.t });
    w.pass(1000);
    assert.equal(JSON.parse(w.g.store.meta('last_spawn_req_result')).code, 'busy');
    assert.equal(w.g.state().eventId, live);
    r = requestSpawn(w.db, { warnSec: 0, force: true, at: w.t });
    w.pass(1000);
    assert.notEqual(w.g.state().eventId, live);
    assert.equal(row(w, 'SELECT outcome FROM golem_events WHERE event_id = ?', live).outcome, 'aborted');
    // an expired request (61 s old) never runs
    w.g.spawnNow({ force: true });
    const before = row(w, 'SELECT COUNT(*) AS n FROM golem_events').n;
    requestSpawn(w.db, { warnSec: 0, force: true, at: w.t - 61_000 });
    w.pass(1000);
    assert.equal(JSON.parse(w.g.store.meta('last_spawn_req_result')).code, 'expired');
    assert.equal(row(w, 'SELECT COUNT(*) AS n FROM golem_events').n, before);
    assert.equal(row(w, "SELECT COUNT(*) AS n FROM golem_events WHERE outcome = 'active'").n, 1);
    w.clean();
  } finally { w.end(); }
});

test('CLI: golem spawn-now refuses without tables or with another schema (nothing written); report text and --json', () => {
  const out = [];
  const chat = chatStub();
  const bare = openYearStore({ file: ':memory:', now: () => T0 });
  assert.equal(cli(['golem', 'spawn-now'], { env: { USER: 'op' }, out: (l) => out.push(l), store: chat, yearStore: bare }), 2);
  assert.match(out.at(-1), /no golem tables/);
  assert.equal(bare.db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE 'golem%'").get().n, 0, 'the CLI never creates them');
  bare.db.exec('CREATE TABLE golem_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID');
  assert.equal(cli(['golem', 'spawn-now'], { env: {}, out: (l) => out.push(l), store: chat, yearStore: bare }), 2);
  assert.match(out.at(-1), /not the golem-1 schema/);
  assert.equal(bare.db.prepare('SELECT COUNT(*) AS n FROM golem_meta').get().n, 0);

  const w = world({ start: Date.now() }); // the CLI stamps its request with the wall clock
  try {
    assert.equal(cli(['golem', 'spawn-now', '--warn', 'x'], { env: {}, out: (l) => out.push(l), store: chat, yearStore: w.y.store }), 2);
    assert.equal(cli(['golem', 'spawn-now', '--warn', '0', '--force'], { env: { USER: 'op' }, out: (l) => out.push(l), store: chat, yearStore: w.y.store }), 0);
    assert.match(out.at(-1), /spawn requested/);
    assert.equal(chat.audits.at(-1).what, 'golem_spawn_now');
    const req = JSON.parse(w.g.store.meta('spawn_req'));
    assert.equal(req.force, true);
    assert.equal(req.warnSec, 0);
    w.pass(1000);
    assert.equal(w.g.phase(), 'active');
    const a = w.tab('cli-1');
    w.defeat(a);
    w.pass(100);
    out.length = 0;
    assert.equal(cli(['golem', 'report', '--days', '3'], { env: {}, out: (l) => out.push(l), store: chat, yearStore: w.y.store }), 0);
    assert.match(out.join('\n'), /events: 1 \(active=0 defeated=1/);
    assert.match(out.join('\n'), /invariants: golem clean; econ clean/);
    out.length = 0;
    assert.equal(cli(['golem', 'report', '--json'], { env: {}, out: (l) => out.push(l), store: chat, yearStore: w.y.store }), 0);
    const j = JSON.parse(out[0]);
    assert.equal(j.events, 1);
    assert.equal(j.byOutcome.defeated, 1);
    assert.equal(j.rewards.xp, 40);
    assert.equal(j.invariants.golem, true);
    assert.equal(j.invariants.econ, true);
    assert.equal(cli(['golem', 'report', '--days', '0'], { env: {}, out: (l) => out.push(l), store: chat, yearStore: w.y.store }), 2);
    assert.equal(cli(['golem', 'nope'], { env: {}, out: (l) => out.push(l), store: chat, yearStore: w.y.store }), 2);
  } finally { w.end(); }
});

// ---- 4. scaling --------------------------------------------------------------------------------------------------

test('anti-AFK scaling: only holders with an accepted hit raise max HP, proportionally, never above 20 % left or shrinking', () => {
  const w = world();
  try {
    const a = w.tab('scale-a'), b = w.tab('scale-b'), afk = w.tab('scale-afk');
    afk.pos = { x: w.spot().x + 3, y: 18.55, z: w.spot().z + 3 };
    w.g.spawnNow();
    assert.equal(w.g.state().maxHp, 300);
    w.pass(5000);
    assert.equal(w.g.state().maxHp, 300, 'standing near is not attacking');
    let ack = w.hit(a);
    assert.deepEqual([ack.ok, ack.dmg, ack.crit, ack.hp, ack.maxHp, ack.myDamage], [true, GOLEM_HIT_DAMAGE, false, 290, 300, 10]);
    ack = w.hit(b);
    // 290/300 scaled to 520, then b's 10
    assert.equal(ack.maxHp, computeGolemMaxHp(2));
    assert.equal(ack.hp, Math.round(290 * (520 / 300)) - 10);
    assert.equal(w.g.state().attackers, 2);
    assert.equal(w.g.state().peak, 2);
    // the HP share never jumps backward: 280/300 before b, 493/520 after
    for (let k = 0; k < 40 && w.g.state().hp / w.g.state().maxHp > 0.2; k++) w.hit(a, { aimDy: 5.8 });
    const late = w.tab('scale-late');
    const before = w.g.state();
    ack = w.hit(late);
    assert.equal(ack.maxHp, before.maxHp, 'at or under 20 %: a new attacker no longer scales');
    assert.equal(w.g.state().attackers, 3);
    assert.equal(w.g.state().peak, 2);
  } finally { w.end(); }
});

// ---- 5. anti-cheat -------------------------------------------------------------------------------------------------

test('anti-cheat: crit from the server arc only, range, unthrown and reused throws, broom, stale, opt-out, misses, rate', () => {
  const w = world();
  try {
    const a = w.tab('cheat-a');
    w.g.spawnNow();
    // a body hit claimed at crown height: still 10
    let th = w.throwAt(a, { aimDy: 1.5 });
    const P = evalSnowArc(th.o, th.v, th.T, SNOW_LIMITS.gravity);
    let ack = w.claim(a, th, { p: [P[0], P[1] + 1.7, P[2]] });
    assert.equal(ack.ok, true, JSON.stringify(ack));
    assert.deepEqual([ack.dmg, ack.crit], [GOLEM_HIT_DAMAGE, false]);
    // a real crown hit on the scaled ~6.8 m giant: 15
    ack = w.hit(a, { aimDy: 5.8 });
    assert.deepEqual([ack.ok, ack.dmg, ack.crit], [true, GOLEM_CRIT_DAMAGE, true]);
    // a snowball hitting the scaled outer body/arm (3.0 m beside center, mid-torso height) registers
    const side = (200 * Math.PI) / 180;
    ack = w.hit(a, { aimDy: 3.5, aimOff: [-Math.sin(side) * 3.0, Math.cos(side) * 3.0] });
    assert.deepEqual([ack.ok, ack.dmg, ack.crit], [true, GOLEM_HIT_DAMAGE, false]);
    // the same throw twice
    th = w.throwAt(a);
    assert.equal(w.claim(a, th).ok, true);
    a.frame({ t: 'golem_hit', s: th.s, p: evalSnowArc(th.o, th.v, th.T) });
    assert.equal(a.last('golem_hit_ack').code, 'no_throw');
    // a seq never thrown
    a.frame({ t: 'golem_hit', s: 999, p: [w.spot().x, w.spot().y + 1, w.spot().z] });
    assert.equal(a.last('golem_hit_ack').code, 'no_throw');
    w.pass(1500);
    // out of range: origin 40 m away (the throw itself is fine for snow)
    th = w.throwAt(a, { dist: 39.5, speed: 26, aimDy: 1.5 });
    assert.equal(w.claim(a, th).code, 'range');
    // a miss: aimed 5.5 m beside the scaled Golem, across the line of the throw
    th = w.throwAt(a, { aimOff: [-Math.sin(side) * 5.5, Math.cos(side) * 5.5] });
    assert.equal(w.claim(a, th).code, 'miss');
    // a claimed point nowhere near the ball
    th = w.throwAt(a);
    assert.equal(w.claim(a, th, { p: [w.spot().x, w.spot().y + 1, w.spot().z + 2.5] }).code, 'traj');
    // too early: the claim names a time before the ball got there
    th = w.throwAt(a, { dist: 20 });
    assert.equal(w.claim(a, th, { waitMs: 40 }).code, 'miss');
    // a broom rider
    th = w.throwAt(a);
    a.meta.broom = { id: 1 };
    assert.equal(w.claim(a, th).code, 'riding');
    delete a.meta.broom;
    // stale: nothing heard from the socket for 13 s (the throw itself expired too, so this checks staleness first)
    th = w.throwAt(a);
    w.pass(Math.round(th.T * 1000));
    a.lastMsgAt = w.t - 13_000;
    a.frame({ t: 'golem_hit', s: th.s, p: evalSnowArc(th.o, th.v, th.T) });
    assert.equal(a.last('golem_hit_ack').code, 'stale');
    w.pass(700);
    // snowball fights turned off
    th = w.throwAt(a);
    a.frame({ t: 'snow_opt', on: false, seq: 2 });
    assert.equal(w.claim(a, th).code, 'opt_out');
    a.frame({ t: 'snow_opt', on: true, seq: 3 });
    w.pass(3000);
    // bad frames: unknown key, a big frame
    a.frame({ t: 'golem_hit', s: 1, p: [1, 1, 1], dmg: 999 });
    assert.equal(a.last('golem_hit_ack').code, 'bad_args');
    a.frame({ t: 'golem_hit', s: 1, p: [1, 1, 1], pad: 'z'.repeat(600) });
    assert.equal(a.last('golem_hit_ack').code, 'bad_args');
    w.pass(3000);
    // the frame rate: 3/s, burst 5
    for (let i = 0; i < 9; i++) a.frame({ t: 'golem_hit', s: 5000 + i, p: [1, 1, 1] });
    assert.ok(a.of('golem_hit_ack').slice(-9).some((m) => m.code === 'rate'));
    const hp = w.g.state().hp;
    assert.equal(hp, 300 - 10 - 15 - 10 - 10, 'only the four good hits counted');
    assert.equal(a.hubSaw.filter((s) => s.includes('golem_')).length, 0);
  } finally { w.end(); }

  // not active
  const w2 = world();
  try {
    const a = w2.tab('cheat-b');
    const th = w2.throwAt(a);
    assert.equal(w2.claim(a, th).code, 'not_active');
  } finally { w2.end(); }
});

test('anti-cheat: a building between the thrower and the Golem blocks the hit (footprint line of sight)', () => {
  const S0 = { x: 137.43, z: 495.51 };
  // a tall wall 6 m south-west of the Golem, across the line from 12 m at 225 degrees
  const a = (225 * Math.PI) / 180;
  const cx = S0.x + Math.cos(a) * 6, cz = S0.z + Math.sin(a) * 6;
  const ux = -Math.sin(a), uz = Math.cos(a);
  const fp = [[cx - ux * 4 - 0.3, cz - uz * 4 - 0.3], [cx + ux * 4 - 0.3, cz + uz * 4 - 0.3], [cx + ux * 4 + 0.3, cz + uz * 4 + 0.3], [cx - ux * 4 + 0.3, cz - uz * 4 + 0.3]];
  const xs = fp.map((p) => p[0]), zs = fp.map((p) => p[1]);
  const wall = { fp, top: 40, minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
  assert.equal(segmentBlocked([wall], S0.x + Math.cos(a) * 12, S0.z + Math.sin(a) * 12, S0.x, S0.z, 20), true);
  assert.equal(segmentBlocked([{ ...wall, top: 19 }], S0.x + Math.cos(a) * 12, S0.z + Math.sin(a) * 12, S0.x, S0.z, 20), false, 'a low roof does not block');
  const w = world({ buildings: [wall] });
  try {
    const c = w.tab('los-1');
    w.g.spawnNow();
    assert.equal(w.hit(c, { angle: 225 }).code, 'blocked');
    assert.equal(w.hit(c, { angle: 45 }).ok, true, 'from the other side it lands');
  } finally { w.end(); }
  // the real map: no building blocks the open lawn around the Golem
  const w3 = world();
  try {
    const S = w3.spot();
    for (let deg = 0; deg < 360; deg += 15) {
      const r = (deg * Math.PI) / 180;
      assert.equal(w3.g._internals.segmentBlocked(S.x + Math.cos(r) * 20, S.z + Math.sin(r) * 20, S.x, S.z, S.y + 1), false, `${deg}`);
    }
    assert.ok(w3.g._internals.buildings().length > 0, 'the real footprints were loaded');
  } finally { w3.end(); }
});

// ---- 6. shockwaves, piles ------------------------------------------------------------------------------------------

test('shockwave: first telegraph 12 s after landing, impact 2.2 s later with the knockback numbers, next 16-22 s later', () => {
  const w = world({ waveRng: () => 0.5 });
  try {
    const c = w.tab('wave-1');
    w.g.spawnNow();
    const land = w.t;
    w.pass(11_900);
    assert.equal(c.of('golem_wave').length, 0);
    w.pass(200);
    const tel = c.last('golem_wave');
    assert.deepEqual({ ...tel, at: undefined }, { t: 'golem_wave', eventId: w.g.state().eventId, waveId: 1, phase: 'telegraph', at: undefined, impactAt: tel.at + GOLEM_WAVE_TELEGRAPH_MS, radius: GOLEM_WAVE_RADIUS });
    assert.ok(tel.at - land >= 12_000 && tel.at - land < 12_200);
    assert.equal(w.g._internals.stateFrame(c).wave.waveId, 1, 'a late joiner sees the telegraph in its state');
    w.pass(2200);
    const imp = c.last('golem_wave');
    assert.deepEqual({ phase: imp.phase, waveId: imp.waveId, radius: imp.radius, slowMs: imp.slowMs, slowFactor: imp.slowFactor, pushSpeed: imp.pushSpeed },
      { phase: 'impact', waveId: 1, radius: 9.2, slowMs: 3500, slowFactor: 0.55, pushSpeed: 11.5 });
    assert.equal(w.g.state().nextWaveAt - imp.at, 19_000, 'the middle of 16-22 s');
    assert.equal(w.g.triggerWaveNow(), 2);
    assert.equal(w.g.triggerWaveNow(), null, 'one at a time');
  } finally { w.end(); }
});

test('piles: within 45 m of an active Golem a pile never runs dry (a scoop still takes its time); when idle it does', () => {
  const w = world();
  try {
    const scoop = (c, holdMs = 1300) => {
      const before = w.snow.getCarry(c.id);
      c.pos = { x: PILE.x, y: 18.55, z: PILE.z };
      c.frame({ t: 'snow_gather', op: 'start', pid: PILE.id });
      w.pass(holdMs);
      c.frame({ t: 'snow_gather', op: 'done', pid: PILE.id });
      w.pass(1000);
      return w.snow.getCarry(c.id) - before;
    };
    const c = w.tab('pile-1'), d = w.tab('pile-2'), e = w.tab('pile-3');
    w.gather(c, 5);
    for (let k = 0; k < 6 && w.snow.getPile(PILE.id).stock > 0; k++) scoop(d);
    assert.equal(w.snow.getPile(PILE.id).stock, 0, 'idle: the drift runs dry');
    assert.equal(scoop(e), 0, 'idle: an empty drift gives nothing');
    w.g.spawnNow();
    for (let k = 0; k < 5; k++) assert.equal(scoop(e), 1, `active: scoop ${k + 1} still gives`);
    assert.equal(w.snow.getCarry(e.id), 5);
    assert.equal(w.snow.getPile(PILE.id).stock, 1);
    const f = w.tab('pile-4');
    assert.equal(scoop(f, 300), 0, 'a rushed scoop is still refused');
    assert.equal(scoop(f), 1);
  } finally { w.end(); }
});

// ---- 7. defeat and payout ------------------------------------------------------------------------------------------

test('defeat: outcome and damage snapshot first, one atomic payout per holder, deed, ledger, reward frame, Top 3 chat', async () => {
  // a: chest + scarf; b: nothing; c below 30 damage gets nothing
  const w = world({ golemRng: scriptRng([0, 0, 9999, 9999]) });
  try {
    const a = w.tab('def-a'), b = w.tab('def-b'), c = w.tab('def-c');
    w.g.spawnNow();
    const id = w.g.state().eventId;
    w.hit(c);
    w.hit(b, { aimDy: 5.8 }); w.hit(b, { aimDy: 5.8 });
    w.defeat(a);
    const ev = row(w, 'SELECT * FROM golem_events WHERE event_id = ?', id);
    assert.equal(ev.outcome, 'defeated');
    assert.equal(Number(ev.participants), 3);
    assert.equal(Number(ev.qualifiers), 2);
    assert.equal(Number(ev.peak_players), 3);
    const top3 = JSON.parse(ev.top3_json);
    assert.deepEqual(top3.map((r) => r.rank), [1, 2, 3]);
    assert.equal(top3[0].holder, w.holder('def-a'));
    assert.ok(!('name' in top3[0]), 'the database keeps holder ids and numbers only');
    const dmg = rows(w, 'SELECT holder, damage, paid FROM golem_damage WHERE event_id = ? ORDER BY damage DESC', id);
    assert.deepEqual(dmg.map((r) => Number(r.paid)), [1, 1, 1]);
    assert.equal(Number(dmg[2].damage), 10);
    const ra = w.g.store.rewardOf(id, w.holder('def-a'));
    assert.deepEqual({ xp: Number(ra.xp), silver: Number(ra.silver), chest: Number(ra.chest), cosmetic: ra.cosmetic, bound: Number(ra.bound) },
      { xp: 40, silver: 10, chest: 1, cosmetic: 'wear.top.golem-scarf', bound: 0 });
    const rb = w.g.store.rewardOf(id, w.holder('def-b'));
    assert.deepEqual([Number(rb.xp), Number(rb.silver), Number(rb.chest), rb.cosmetic], [40, 10, 0, '']);
    assert.equal(w.g.store.rewardOf(id, w.holder('def-c')), null, 'below 30 damage: no reward');
    // the economy rows: one golem_reward row per paid thing, unbound for an account
    const led = rows(w, "SELECT item_kind, qty_delta, silver_delta, note FROM econ_ledger WHERE holder = ? AND kind = 'golem_reward' ORDER BY id", w.holder('def-a'));
    assert.deepEqual(led.map((r) => [r.item_kind, Number(r.qty_delta), Number(r.silver_delta)]), [[null, 0, 10], ['chest.book', 1, 0], ['wear.top.golem-scarf', 1, 0]]);
    assert.equal(led[0].note, `${golemDayKey(w.t)}#${id}`);
    const scarf = row(w, "SELECT bound FROM econ_items WHERE holder = ? AND kind = 'wear.top.golem-scarf'", w.holder('def-a'));
    assert.equal(Number(scarf.bound), 0, 'an account gets it tradeable');
    assert.ok(w.y.store.hasDeed(w.holder('def-a'), `g:${id}`));
    // frames
    const rf = a.last('golem_reward');
    assert.deepEqual({ ...rf }, { t: 'golem_reward', eventId: id, damage: Number(dmg[0].damage), xp: 40, silver: 10, chest: 1, cosmetic: 'wear.top.golem-scarf', bound: 0 });
    assert.equal(c.of('golem_reward').length, 0);
    const df = a.last('golem_defeat');
    assert.equal(df.participants, 3);
    assert.deepEqual(df.top3.map((r) => r.name), ['def-a', 'def-b', 'def-c']);
    assert.match(w.chatLines(c).at(-1), /^The Giant Snow Golem has fallen! Top damage: 1\. def-a \(\d+\), 2\. def-b \(30\), 3\. def-c \(10\)\.$/);
    assert.ok(a.of('econ_state').length > 0, 'the Bag state was pushed');
    assert.equal(w.g.phase(), 'defeated');
    w.pass(8000);
    assert.equal(w.g.phase(), 'idle');
    await settle();
    w.clean();
  } finally { w.end(); }
});

test('guests are paid like accounts, with every drop bound; accounts get theirs unbound', () => {
  const w = world({ golemRng: scriptRng([0, 500, 0, 500]) }); // a chest and a crown for each
  try {
    const gst = w.tab(null, { guestToken: 'guest-token-aaaaaaaaaaaaaaaa1' });
    const acc = w.tab('bound-acc');
    w.g.spawnNow();
    w.hit(gst, { aimDy: 5.8 }); w.hit(gst, { aimDy: 5.8 });
    w.defeat(acc);
    const gh = w.y.hub ? null : w.y.holderIdOf(gst);
    const id = row(w, 'SELECT event_id FROM golem_events').event_id;
    const rg = w.g.store.rewardOf(id, gh);
    assert.deepEqual([Number(rg.xp), Number(rg.silver), Number(rg.chest), rg.cosmetic, Number(rg.bound)], [40, 10, 1, 'wear.hat.frost-crown', 1]);
    const gi = rows(w, 'SELECT kind, bound, bind_contents FROM econ_items WHERE holder = ? ORDER BY kind', gh);
    assert.deepEqual(gi.map((r) => [r.kind, Number(r.bound), Number(r.bind_contents)]), [['chest.book', 1, 1], ['wear.hat.frost-crown', 1, 0]]);
    const ai = rows(w, 'SELECT kind, bound FROM econ_items WHERE holder = ? ORDER BY kind', w.holder('bound-acc'));
    assert.deepEqual(ai.map((r) => [r.kind, Number(r.bound)]), [['chest.book', 0], ['wear.hat.frost-crown', 0]]);
    assert.equal(gst.last('golem_reward').bound, 1);
    w.clean();
  } finally { w.end(); }
});

// ---- 8. daily caps, merge, forget (store level, the real economy) -----------------------------------------------------

/** One defeated admin event of `damage` for each holder, paid through the module's own payout. -> event id */
function fakeDefeat(w, holders, { damage = 60 } = {}) {
  const s = w.g.store;
  const id = `admin-${w.t}-${Math.floor(Math.random() * 1e6)}`;
  s.insertEvent({ eventId: id, source: 'admin', dayKey: golemDayKey(w.t), startedAt: w.t, maxHp: 300 });
  s.finishEvent(id, {
    outcome: 'defeated', endedAt: w.t, maxHp: 300, peakPlayers: 1, participants: holders.length, qualifiers: holders.length,
    totalDamage: damage * holders.length, damage: holders.map((h) => ({ holder: h, damage })),
  });
  w.g.payUnpaid();
  w.t += 60_000;
  return id;
}

test('daily caps: 3 rewarded events, 120 XP, 20 WB, 1 chest, 1 cosmetic a Reno day; the 4th is recorded with nothing', () => {
  const w = world({ golemRng: () => 0 }); // every roll a drop
  try {
    const h = w.holder('cap-1');
    const ids = [0, 1, 2, 3].map(() => fakeDefeat(w, [h]));
    const got = ids.map((id) => w.g.store.rewardOf(id, h)).map((r) => [Number(r.xp), Number(r.silver), Number(r.chest), r.cosmetic !== '' ? 1 : 0]);
    assert.deepEqual(got, [[40, 10, 1, 1], [40, 10, 0, 0], [40, 0, 0, 0], [0, 0, 0, 0]]);
    assert.deepEqual(w.g.store.dailyOf(h, golemDayKey(w.t)), { eventsPaid: 3, xpPaid: 120, silverPaid: GOLEM_DAILY_WB_CAP, chestsPaid: 1, cosmetics: 1 });
    // the next Reno day starts again
    w.t = renoWallToMs(2026, 12, 10, 9);
    const id5 = fakeDefeat(w, [h]);
    assert.equal(Number(w.g.store.rewardOf(id5, h).silver), 10);
    w.clean();
  } finally { w.end(); }
});

test('wallet near MAX_SILVER and a full Bag: the payout never fails (WB clamped, items to Pending)', async () => {
  const { MAX_SILVER } = await import('../../shared/econ.js');
  const w = world({ golemRng: () => 0 });
  try {
    const h = w.holder('full-1');
    w.y.store.tx(() => {
      w.e.store.grantInTx(h, 'box.wear', 1, { ledgerKind: 'admin', system: true, note: 'wallet' });
      const have = Number(row(w, 'SELECT silver FROM econ_wallet WHERE holder = ?', h).silver);
      const add = MAX_SILVER - 4 - have;
      w.db.prepare("INSERT INTO econ_ledger (holder, at, kind, silver_delta, note) VALUES (?, ?, 'admin', ?, 'fill')").run(h, w.t, add);
      w.db.prepare('UPDATE econ_wallet SET silver = silver + ? WHERE holder = ?').run(add, h);
    });
    // fill every Bag slot (wear pieces do not stack)
    const wear = ['wear.hat.frost-crown', 'wear.top.golem-scarf'];
    for (let i = 0; i < 60 && !row(w, "SELECT COUNT(*) AS n FROM econ_items WHERE holder = ? AND place = 'pending'", h).n; i++) {
      const r = w.e.store.grant(h, wear[i % 2], 1, { ledgerKind: 'admin', system: true, note: 'fill' });
      assert.equal(r.ok, true, JSON.stringify(r));
    }
    const pendingBefore = row(w, "SELECT COUNT(*) AS n FROM econ_items WHERE holder = ? AND place = 'pending'", h).n;
    const id = fakeDefeat(w, [h]);
    const r = w.g.store.rewardOf(id, h);
    assert.deepEqual([Number(r.xp), Number(r.silver), Number(r.chest), r.cosmetic], [40, 4, 1, 'wear.top.golem-scarf'], 'the reward row keeps what was paid');
    assert.equal(w.g.store.dailyOf(h, golemDayKey(w.t - 60_000)).silverPaid, 4, 'the day counts the 4 WB paid');
    assert.equal(Number(row(w, 'SELECT silver FROM econ_wallet WHERE holder = ?', h).silver), MAX_SILVER, 'Wolf Bucks clamped to the room');
    assert.equal(row(w, "SELECT COUNT(*) AS n FROM econ_items WHERE holder = ? AND place = 'pending'", h).n, pendingBefore + 2, 'the chest and the scarf wait in Pending');
    assert.equal(w.g.store.unpaidCount(), 0);
    w.clean();
  } finally { w.end(); }
});

test('merge: golem_daily by capped SUM (10 + 10 = 20 WB, then no more), rows move, live damage folds; forget deletes', () => {
  const w = world({ golemRng: () => 9999 });
  try {
    const g = Number(w.y.store.createGuest('tok-merge-aaaaaaaaaaaaaaaaaaaa').id);
    const a = w.holder('merge-acct');
    fakeDefeat(w, [g]);
    fakeDefeat(w, [a]);
    const day = golemDayKey(w.t);
    assert.equal(w.g.store.dailyOf(g, day).silverPaid, 10);
    // the real guest-to-account merge (YEAR marks it, the economy runs it and calls the Golem's hook)
    const r = w.y.store.tx(() => {
      w.db.prepare('UPDATE holders SET merged_into = ?, merged_at = ? WHERE id = ?').run(a, w.t, g);
      return w.e.store.mergeInTx(g, a, w.t);
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(w.g.store.dailyOf(a, day), { eventsPaid: 2, xpPaid: 80, silverPaid: 20, chestsPaid: 0, cosmetics: 0 });
    for (const t of ['golem_daily', 'golem_rewards', 'golem_damage']) assert.equal(row(w, `SELECT COUNT(*) AS n FROM ${t} WHERE holder = ?`, g).n, 0, t);
    assert.equal(row(w, 'SELECT COUNT(*) AS n FROM golem_rewards WHERE holder = ?', a).n, 2, 'the guest reward row moved');
    const id3 = fakeDefeat(w, [a]);
    assert.deepEqual([Number(w.g.store.rewardOf(id3, a).silver), Number(w.g.store.rewardOf(id3, a).xp)], [0, 40], 'the day has its 20 WB');
    w.clean();

    // a guest that merges mid-fight: its damage counts for the account
    const ga = w.tab(null, { guestToken: 'guest-token-bbbbbbbbbbbbbbbbbb2' });
    w.g.spawnNow();
    w.hit(ga, { aimDy: 5.8 }); w.hit(ga, { aimDy: 5.8 });
    const gh = w.y.holderIdOf(ga);
    const acct2 = w.holder('merge-acct-2');
    w.y.store.tx(() => {
      w.db.prepare('UPDATE holders SET merged_into = ?, merged_at = ? WHERE id = ?').run(acct2, w.t, gh);
      return w.e.store.mergeInTx(gh, acct2, w.t);
    });
    assert.equal(w.g.state().damage[acct2], 30);
    assert.equal(w.g.state().damage[gh], undefined);

    // forget: every golem row of the holder goes; the anonymous event history stays
    const events = row(w, 'SELECT COUNT(*) AS n FROM golem_events').n;
    w.y.store.tx(() => w.e.store.forgetInTx(a));
    for (const t of ['golem_daily', 'golem_rewards', 'golem_damage']) assert.equal(row(w, `SELECT COUNT(*) AS n FROM ${t} WHERE holder = ?`, a).n, 0, t);
    assert.equal(row(w, 'SELECT COUNT(*) AS n FROM golem_events').n, events);
  } finally { w.end(); }
});

test('merge while the Golem was not hooked: its rows are reconciled into the account when it opens', () => {
  const w = world({ golemRng: () => 9999 });
  try {
    const g = Number(w.y.store.createGuest('tok-recon-aaaaaaaaaaaaaaaaaaaa').id);
    const a = w.holder('recon-acct');
    fakeDefeat(w, [g]);
    w.g.close();
    w.y.store.tx(() => {
      w.db.prepare('UPDATE holders SET merged_into = ?, merged_at = ? WHERE id = ?').run(a, w.t, g);
      return w.e.store.mergeInTx(g, a, w.t);
    });
    assert.equal(row(w, 'SELECT COUNT(*) AS n FROM golem_daily WHERE holder = ?', g).n, 1, 'not hooked: the guest rows stayed');
    w.reattach();
    assert.equal(row(w, 'SELECT COUNT(*) AS n FROM golem_daily WHERE holder = ?', g).n, 0);
    assert.equal(w.g.store.dailyOf(a, golemDayKey(w.t)).silverPaid, 10);
    w.clean();
  } finally { w.end(); }
});

test('a held economy: damage rows wait unpaid and durable, and are paid once the economy is back', () => {
  const w = world({ golemRng: () => 9999 });
  try {
    const a = w.tab('held-1');
    w.g.spawnNow();
    w.hub.econHeld = { stop() {} };
    w.defeat(a);
    const id = row(w, 'SELECT event_id FROM golem_events').event_id;
    assert.equal(Number(row(w, 'SELECT paid FROM golem_damage WHERE event_id = ?', id).paid), 0);
    assert.equal(w.g.store.unpaidCount(), 1);
    assert.equal(a.of('golem_reward').length, 0);
    // a restart while held: the row is still there
    w.reattach();
    w.pass(PAY_SWEEP_MS + 100);
    assert.equal(w.g.store.unpaidCount(), 1);
    a.frame({ t: 'golem_hello' }); // the client says hello again after a restart
    w.hub.econHeld = null;
    w.pass(PAY_SWEEP_MS + 100);
    assert.equal(w.g.store.unpaidCount(), 0);
    assert.equal(Number(w.g.store.rewardOf(id, w.holder('held-1')).xp), 40);
    assert.equal(a.last('golem_reward').eventId, id);
    w.clean();
  } finally { w.end(); }
});

/**
 * ECON held across a defeat while a guest merges into its account and another holder is deleted, none of it hooked:
 * Event 1 pays the guest 10 WB and the account 10 WB; ECON closes (held); Event 2 is defeated with the guest, the
 * account and a holder about to be deleted on it (all unpaid); YEAR merges the guest and deletes the other holder;
 * then ECON attaches again (replaying the merge with no Golem hook). -> { gh, a, d, e1, e2, econ, ga, liveDamage }
 */
function heldMergeScenario(w, { live = false } = {}) {
  const ga = w.tab(null, { guestToken: `guest-token-held-merge-${live ? 'live' : 'direct'}-0001` });
  const gh = Number(w.y.holderIdOf(ga));
  const a = w.holder(`held-merge-acct-${live ? 1 : 2}`);
  const dPid = `held-merge-gone-${live ? 1 : 2}`;
  const d = w.holder(dPid);
  const e1 = fakeDefeat(w, [gh, a]);
  const day = golemDayKey(w.t);
  assert.equal(w.g.store.dailyOf(gh, day).silverPaid, 10, 'the guest earned 10 WB in Event 1');
  assert.equal(w.g.store.dailyOf(a, day).silverPaid, 10, 'the account earned 10 WB in Event 1');
  // ECON held: closed and not on the hub; nothing below reaches the Golem's hooks
  w.e.close();
  const held = { stop() { if (w.hub.econHeld === held) w.hub.econHeld = null; } };
  w.hub.econHeld = held;
  const e2 = fakeDefeat(w, [gh, a, d]);
  assert.equal(w.g.store.unpaidOf(e2).length, 3, 'held: Event 2 waits unpaid');
  let liveDamage = 0;
  if (live) {
    w.g.spawnNow();
    w.hit(ga, { aimDy: 5.8 }); w.hit(ga, { aimDy: 5.8 });
    liveDamage = w.g.state().damage[gh];
    assert.ok(liveDamage > 0, 'the guest hit the live Golem');
  }
  // YEAR merges the guest and deletes the other holder while ECON (and so the Golem's hooks) is off
  assert.equal(w.y.store.mergeGuestToAccount(gh, a, w.t).merged, true);
  assert.equal(w.y.store.forgetAccount(dPid), true);
  assert.equal(Number(row(w, 'SELECT paid FROM golem_damage WHERE event_id = ? AND holder = ?', e2, gh).paid), 0, 'unhooked: the guest row stayed');
  assert.equal(row(w, 'SELECT COUNT(*) AS n FROM golem_damage WHERE holder = ?', d).n, 1, 'unhooked: the gone holder row stayed');
  if (live) assert.equal(w.g.state().damage[gh], liveDamage, 'unhooked: live damage still on the guest');
  // ECON recovers: the merge is replayed with no Golem hook on
  const econ = attachEcon(w.hub, { ECON_MARKET: '0', ECON_ENABLED: '1', ECON_BOOK_GATE: '0' }, { chatStore: w.chat, now: () => w.t, heldRetryMs: 1e9 });
  assert.ok(econ, 'ECON attached again');
  assert.equal(w.hub.econ, econ);
  assert.equal(w.hub.econHeld ?? null, null);
  assert.ok(row(w, 'SELECT 1 AS x FROM econ_merged WHERE guest = ?', gh), 'the replay recorded the merge');
  return { gh, a, d, e1, e2, econ, ga, liveDamage, day };
}

const golemSilverOf = (w, holder, eventId) => Number(row(w, `SELECT COALESCE(SUM(silver_delta), 0) AS s FROM econ_ledger
  WHERE kind = 'golem_reward' AND holder = ? AND note LIKE ?`, holder, `%#${eventId}`).s);
const holderProblems = (problems) => problems.filter((p) => p.code === 'golem_holder_gone' || p.code === 'golem_holder_retired');

test('held economy recovers after an unhooked merge and delete: hooks reconcile, live damage folds, the day cap holds', () => {
  const w = world({ golemRng: () => 9999 });
  let econ = null;
  try {
    const sc = heldMergeScenario(w, { live: true });
    econ = sc.econ;
    const { gh, a, d, e2, day } = sc;
    assert.ok(holderProblems(w.g.store.checkGolemInvariants()).length > 0, 'before the hooks: retired and gone rows are there');
    w.pass(PAY_SWEEP_MS + 100); // the tick hooks the recovered economy, reconciles, folds, then pays
    assert.ok(w.logs.some((l) => l.ev === 'golem_reconcile' && l.at === 'hooks' && l.merged >= 1 && l.deleted >= 1), 'reconciled on hook');
    for (const t of ['golem_daily', 'golem_rewards', 'golem_damage']) {
      assert.equal(row(w, `SELECT COUNT(*) AS n FROM ${t} WHERE holder = ?`, gh).n, 0, `no ${t} row of the merged guest`);
      assert.equal(row(w, `SELECT COUNT(*) AS n FROM ${t} WHERE holder = ?`, d).n, 0, `no ${t} row of the deleted holder`);
    }
    // the live fight's guest damage counts for the account
    assert.equal(w.g.state().damage[a], sc.liveDamage);
    assert.equal(w.g.state().damage[gh], undefined);
    // Event 2: one summed row for the account, paid once, with no Wolf Bucks past the shared 20 WB day
    const dmg = row(w, 'SELECT damage, paid FROM golem_damage WHERE event_id = ? AND holder = ?', e2, a);
    assert.deepEqual([Number(dmg.damage), Number(dmg.paid)], [120, 1]);
    const r2 = w.g.store.rewardOf(e2, a);
    assert.deepEqual([Number(r2.xp), Number(r2.silver)], [40, 0], 'Event 2 pays XP only: the day has its 20 WB');
    assert.equal(golemSilverOf(w, a, e2), 0, 'no Event 2 Wolf Bucks in the ledger');
    assert.deepEqual(w.g.store.dailyOf(a, day), { eventsPaid: 3, xpPaid: 120, silverPaid: 20, chestsPaid: 0, cosmetics: 0 });
    assert.equal(w.g.store.unpaidCount(), 0);
    assert.deepEqual(w.g.store.checkGolemInvariants(), [], 'golem invariants');
    assert.deepEqual(econ.store.checkInvariants(), [], 'economy invariants');
  } finally { econ?.close(); w.end(); }
});

test('payRowInTx on an unreconciled merged guest and a deleted holder: merge first, cap honoured, no row left behind', () => {
  const w = world({ golemRng: () => 9999 });
  let econ = null;
  try {
    const sc = heldMergeScenario(w);
    econ = sc.econ;
    const { gh, a, d, e2, day } = sc;
    const s = w.g.store; // no tick yet: the Golem has not hooked the recovered economy, nothing reconciled
    const before = s.checkGolemInvariants();
    assert.ok(before.some((p) => p.code === 'golem_holder_retired' && p.holder === gh), 'the guest rows are retired');
    assert.ok(before.some((p) => p.code === 'golem_holder_gone' && p.holder === d), 'the deleted holder rows are gone');
    const byHolder = new Map(s.unpaidOf(e2).map((r) => [Number(r.holder), r]));
    const pay = (r) => w.y.store.tx(() => s.payRowInTx(r, { econStore: econ.store, yearStore: w.y.store, at: w.t }));
    const rg = pay(byHolder.get(gh));
    assert.deepEqual([rg.code, rg.holder, rg.damage, rg.xp, rg.silver, rg.cappedWb], ['paid', a, 120, 40, 0, 10], JSON.stringify(rg));
    for (const t of ['golem_daily', 'golem_rewards', 'golem_damage']) assert.equal(row(w, `SELECT COUNT(*) AS n FROM ${t} WHERE holder = ?`, gh).n, 0, t);
    const ra = pay(byHolder.get(a)); // the account's own row, read before the merge: already paid now
    assert.deepEqual([ra.code, ra.holder], ['already', a]);
    const rd = pay(byHolder.get(d));
    assert.deepEqual([rd.code, rd.holder], ['gone', d]);
    for (const t of ['golem_daily', 'golem_rewards', 'golem_damage']) assert.equal(row(w, `SELECT COUNT(*) AS n FROM ${t} WHERE holder = ?`, d).n, 0, t);
    assert.equal(golemSilverOf(w, a, e2), 0, 'no Event 2 Wolf Bucks');
    assert.deepEqual(s.dailyOf(a, day), { eventsPaid: 3, xpPaid: 120, silverPaid: 20, chestsPaid: 0, cosmetics: 0 });
    assert.equal(row(w, 'SELECT COUNT(*) AS n FROM golem_rewards WHERE event_id = ?', e2).n, 1, 'one reward for Event 2');
    assert.equal(s.unpaidCount(), 0);
    assert.deepEqual(s.checkGolemInvariants(), [], 'golem invariants');
    assert.deepEqual(econ.store.checkInvariants(), [], 'economy invariants');
    // the hooks attaching later find nothing left to move
    w.pass(PAY_SWEEP_MS + 100);
    assert.deepEqual(s.checkGolemInvariants(), [], 'golem invariants after the hooks');

    // the economy refuses two items of one kind in one reward, before any write
    const ledgerRows = row(w, 'SELECT COUNT(*) AS n FROM econ_ledger').n;
    const twice = econ.store.golemReward(a, {
      silver: 5, items: [{ kind: GOLEM_CHEST_KIND }, { kind: GOLEM_CHEST_KIND }], note: golemRewardNote(day, 'admin-dup-1'), at: w.t,
    });
    assert.deepEqual([twice.ok, twice.code], [false, 'bad_args']);
    assert.equal(row(w, 'SELECT COUNT(*) AS n FROM econ_ledger').n, ledgerRows, 'nothing written');
    assert.deepEqual(econ.store.checkInvariants(), [], 'economy invariants');
  } finally { econ?.close(); w.end(); }
});

test('mergeInTx sums same-event damage: unpaid + unpaid stays unpaid (paid once), a rewarded account row stays paid', () => {
  const w = world({ golemRng: () => 9999 });
  try {
    const s = w.g.store;
    const g = Number(w.y.store.createGuest('tok-sum-aaaaaaaaaaaaaaaaaaaaaaa').id);
    const a = w.holder('sum-acct');
    w.e.close(); // nothing pays while the rows are set up
    const held = { stop() { if (w.hub.econHeld === held) w.hub.econHeld = null; } };
    w.hub.econHeld = held;
    const ev1 = fakeDefeat(w, [g, a], { damage: 20 }); // each below the minimum alone
    const ev2 = fakeDefeat(w, [g, a]);
    // the account was paid for Event 2 (stand-in reward row), the guest not
    w.y.store.tx(() => {
      w.db.prepare(`INSERT INTO golem_rewards (event_id, holder, day_key, damage, xp, silver, chest, cosmetic, bound, granted_at)
        VALUES (?, ?, ?, 60, 0, 0, 0, '', 0, ?)`).run(ev2, a, golemDayKey(w.t), w.t);
      w.db.prepare('UPDATE golem_damage SET paid = 1 WHERE event_id = ? AND holder = ?').run(ev2, a);
      w.db.prepare('INSERT INTO golem_daily (holder, day_key, events_paid) VALUES (?, ?, 1)').run(a, golemDayKey(w.t));
      s.mergeInTx(g, a);
    });
    const d1 = s.damageOf(ev1, a);
    const d2 = s.damageOf(ev2, a);
    assert.deepEqual([Number(d1.damage), Number(d1.paid)], [40, 0], 'two unpaid rows: summed, unpaid');
    assert.deepEqual([Number(d2.damage), Number(d2.paid)], [120, 1], 'the rewarded account row stays paid');
    for (const t of ['golem_daily', 'golem_rewards', 'golem_damage']) assert.equal(row(w, `SELECT COUNT(*) AS n FROM ${t} WHERE holder = ?`, g).n, 0, t);
  } finally { w.end(); }
});

// ---- 9. block list -------------------------------------------------------------------------------------------------

test('Top 3: a viewer who blocked a player sees that name masked, in chat and in golem_defeat; others see it', () => {
  const w = world();
  try {
    const top = w.tab('block-top');
    const viewer = w.tab('block-viewer');
    const guestViewer = w.tab(null, { guestToken: 'guest-token-cccccccccccccccccc3' });
    const other = w.tab('block-other');
    w.chat.blocks.add('block-viewer>block-top');
    guestViewer.meta.s2 = { guestBlocks: new Set(['block-top']) };
    w.g.spawnNow();
    w.defeat(top);
    assert.match(w.chatLines(viewer).at(-1), new RegExp(`1\\. ${MASKED_NAME} \\(`));
    assert.doesNotMatch(w.chatLines(viewer).at(-1), /block-top/);
    assert.equal(viewer.last('golem_defeat').top3[0].name, MASKED_NAME);
    assert.equal(guestViewer.last('golem_defeat').top3[0].name, MASKED_NAME);
    assert.match(w.chatLines(other).at(-1), /1\. block-top \(/);
    assert.equal(top.last('golem_defeat').top3[0].name, 'block-top', 'nobody is masked from themself');
  } finally { w.end(); }
});

// ---- 10. report, invariants ------------------------------------------------------------------------------------------

test('report and invariants: counts by outcome and rewards; a broken row is found', () => {
  const w = world({ golemRng: () => 0 });
  try {
    const h = w.holder('rep-1');
    fakeDefeat(w, [h]);
    w.g.spawnNow();
    w.jump(w.t + 480_000);
    const r = golemReport(w.y.store, w.e.store, { days: 7, at: w.t });
    assert.equal(r.ok, true);
    assert.equal(r.report.events, 2);
    assert.deepEqual(r.report.byOutcome, { defeated: 1, escaped: 1 });
    assert.deepEqual({ ...r.report.rewards }, { rows: 1, xp: 40, silver: 10, chests: 1, cosmetics: 1, scarves: 1, crowns: 0, bound: 0 });
    assert.deepEqual(r.golemProblems, []);
    assert.deepEqual(r.econProblems, []);
    assert.ok(r.lines.some((l) => /invariants: golem clean; econ clean/.test(l)));
    // a daily row past the caps for a holder with no merged guest
    w.db.prepare("UPDATE golem_daily SET silver_paid = 30 WHERE holder = ?").run(h);
    assert.ok(w.g.store.checkGolemInvariants().some((p) => p.code === 'golem_daily_cap'));
    w.db.prepare("UPDATE golem_daily SET silver_paid = 10 WHERE holder = ?").run(h);
    // a golem_reward ledger row that takes Wolf Bucks
    w.db.prepare("INSERT INTO econ_ledger (holder, at, kind, silver_delta, note) VALUES (?, ?, 'golem_reward', -5, ?)").run(h, w.t, `${golemDayKey(w.t)}#admin-1-1`);
    assert.ok(w.e.store.checkInvariants().some((p) => p.type === 'golem_reward_row'));
  } finally { w.end(); }
});

test('the economy hook slot is the Golem\'s own: setting and clearing it never unhooks the pets', () => {
  const year = openYearStore({ file: ':memory:', now: () => T0 });
  const econ = openEconStore({ yearStore: year, now: () => T0 });
  const calls = [];
  const offPet = econ.setPetHooks({ onForgetInTx: () => calls.push('pet') });
  const offGolem = econ.setGolemHooks({ onForgetInTx: () => calls.push('golem') });
  const h = Number(year.account('slot-1').id);
  year.tx(() => econ.forgetInTx(h));
  assert.deepEqual(calls, ['pet', 'golem']);
  offGolem();
  const h2 = Number(year.account('slot-2').id);
  year.tx(() => econ.forgetInTx(h2));
  assert.deepEqual(calls, ['pet', 'golem', 'pet'], 'the pets are still hooked');
  econ.setGolemHooks({ onForgetInTx: () => { throw new Error('boom'); } });
  const h3 = Number(year.account('slot-3').id);
  assert.doesNotThrow(() => year.tx(() => econ.forgetInTx(h3)), 'a failing Golem hook never fails a forget');
  offPet();
  // the reward seam's argument checks
  assert.equal(econ.golemReward(h3, { silver: 10, note: 'bad' }).code, 'bad_args');
  assert.equal(econ.golemReward(h3, { silver: 10, items: [{ kind: 'box.wear' }], note: '2026-12-09#admin-1-1' }).code, 'bad_args');
  assert.equal(econ.golemReward(h3, { silver: -1, note: '2026-12-09#admin-1-1' }).code, 'bad_args');
  const ok = econ.golemReward(h3, { silver: 10, items: [{ kind: 'wear.hat.frost-crown' }], note: '2026-12-09#admin-1-1' });
  assert.equal(ok.ok, true);
  assert.deepEqual(econ.checkInvariants(), []);
});
