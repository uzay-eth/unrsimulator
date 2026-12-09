// Professor errands server (docs/designs/professor-errands.md, sections 3 and 4), on the real YEAR and economy modules
// behind a small hub, with the hunt's three hooks (itemCount, takeItems, returnItems) stood in by their contract.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { attachYear } from '../year/index.js';
import { loadYearCampus } from '../year/campus.js';
import { attachEcon } from '../econ/index.js';
import { adjust } from '../econ/admin.js';
import { startServer, client, sleep, until } from '../core/testkit.js';
import { itemById, courseOfBook } from '../../shared/econ.js';
import { ERRAND_ITEM_IDS } from '../../shared/econ-errands.js';
import {
  ERRAND_DWELL_MS, ERRAND_MAX_ACTIVE, ERRAND_PAID_WB_PER_DAY, ERRAND_TYPES_FALLBACK, ERRAND_WB_PER_ERRAND, PROF_IDS,
  dailyErrandsFor, errandById, errandDayKey, profSpotById,
} from '../../shared/prof-errands.js';
import { ARRIVAL_SCAN_MS, attachErrands, isProfErrandsEnabled } from './index.js';
import { ERRAND_SCHEMA_ID, ErrandSchemaError, errandSchemaStatus, openErrandStore } from './store.js';

const campus = loadYearCampus();
const DAY = 86_400_000;
// 2026-12-09 10:00 in Reno (PST, UTC-8)
const T0 = Date.UTC(2026, 11, 9, 18, 0, 0);

function makeChat() {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE accounts (pid TEXT PRIMARY KEY, deleted INTEGER)');
  return {
    add(pid) { db.prepare('INSERT OR IGNORE INTO accounts (pid, deleted) VALUES (?, NULL)').run(pid); },
    accountStatus(pid) { const r = db.prepare('SELECT deleted FROM accounts WHERE pid = ?').get(pid); return !r ? 'missing' : r.deleted ? 'deleted' : 'live'; },
    deletedPids() { return []; }, activeSanction() { return null; },
    q: { blockHas: { get: () => undefined }, blockList: { all: () => [] } },
    close() { db.close(); },
  };
}

let reqN = 0;
const rid = () => `pe-req-${String(++reqN).padStart(6, '0')}`;

/**
 * The real YEAR and economy on an in-memory database, the errands module on top.
 * opts.hunt: false leaves hub.hunt off. opts.errands: false does not attach errands (w.attach() does it later).
 */
function world(opts = {}) {
  const joins = new Set(), ticks = new Set(), authFns = new Set();
  const logs = [];
  let t = opts.start ?? T0;
  let e = null, er = null;
  const hub = {
    conns: new Map(), bots: new Map(), stats: { msgsIn: 0, bytesIn: 0 }, now: () => t,
    auth: {
      canStudy: (c) => c.visitor !== true,
      onChange(fn) { authFns.add(fn); return () => authFns.delete(fn); },
      hasUnrWelcomePending: () => false, redeemUnrWelcome: () => false,
    },
    log: (ev, data) => logs.push({ ev, ...data }), onJoin(fn) { joins.add(fn); return () => joins.delete(fn); },
    onTick(fn) { ticks.add(fn); return () => ticks.delete(fn); },
    send(conn, msg) { conn.inbox.push(JSON.parse(JSON.stringify(msg))); return true; }, broadcast() {}, setLook() {},
  };
  // The hunt's bag, per sign-in (an account's pid, or the socket for a guest), with the real hooks' contract.
  const bags = new Map();
  const bagKey = (conn) => conn.account?.pid || `guest:${conn.id}`;
  const bagOf = (conn) => { const k = bagKey(conn); if (!bags.has(k)) bags.set(k, {}); return bags.get(k); };
  const huntCalls = { take: [], ret: [] };
  const hunt = {
    itemCount(conn, kind) { return Number(bagOf(conn)[kind] || 0); },
    takeItems(conn, kind, n) {
      huntCalls.take.push({ kind, n });
      const bag = bagOf(conn);
      if (!Number.isInteger(n) || n < 1 || (bag[kind] || 0) < n) return 0;
      bag[kind] -= n;
      return n;
    },
    returnItems(conn, kind, n) {
      huntCalls.ret.push({ kind, n });
      const bag = bagOf(conn);
      bag[kind] = (bag[kind] || 0) + n;
      return true;
    },
  };
  if (opts.hunt !== false) hub.hunt = hunt;

  const y = attachYear(hub, { YEAR_ENABLED: '1', NO_DAILY_CAP: '1' }, { force: true, dbFile: ':memory:', campus, now: () => t });
  const chat = makeChat();
  let n = 0;
  let tpSeq = 0;
  const w = {
    y, s: y.store, db: y.store.db, hub, logs, hunt, huntCalls, rollBook: false,
    get e() { return e; }, get er() { return er; },
    tick() { for (const fn of [...ticks]) fn(t); },
    at(at) { t = at; }, get t() { return t; },
    pass(ms) { t += ms; w.tick(); },
    account(pid) { chat.add(pid); return Number(y.store.account(pid).id); },
    holder: (pid) => Number(y.store.account(pid).id),
    boot() { e = attachEcon(hub, { ECON_MARKET: '0', ECON_ENABLED: '1', ECON_BOOK_GATE: '0' }, { chatStore: chat, now: () => t, heldRetryMs: 1e9 }); return e; },
    attach(o = {}) {
      er = attachErrands(hub, { PROF_ERRANDS: '1', ECON_ENABLED: '1' }, { now: () => t, rollBook: () => w.rollBook, ...o });
      return er;
    },
    detach() { er?.close(); er = null; },
    pay(holderId, silver) { const r = adjust(y.store, e.store, holderId, { silver }, 'test'); assert.equal(r.ok, true, JSON.stringify(r)); },
    wb: (holderId) => Number(e.store.stateOf(holderId).silver),
    items: (holderId, kind) => w.db.prepare('SELECT * FROM econ_items WHERE holder = ? AND kind = ? ORDER BY id').all(holderId, kind),
    ledger: (holderId, kind) => w.db.prepare('SELECT * FROM econ_ledger WHERE holder = ? AND kind = ? ORDER BY id').all(holderId, kind),
    finds(key, kind, count) { if (!bags.has(key)) bags.set(key, {}); bags.get(key)[kind] = count; },
    bag: (key) => ({ ...(bags.get(key) || {}) }),
    authChanged(c) { for (const fn of [...authFns]) fn(c); },
    clean() {
      assert.deepEqual(e.store.checkInvariants(), [], 'ECON invariants');
      if (er) assert.deepEqual(er.store.checkErrandInvariants(), [], 'errand invariants');
    },
    end() { hub.econHeld?.stop(); er?.close(); e?.close(); y.close(); chat.close(); },
    /** A tab: signed in as `pid`, or a guest (pid null). */
    tab(pid, id = `tab-${++n}`) {
      const ws = new EventEmitter(); ws.readyState = 1;
      const c = { id, ws, inbox: [], account: pid ? { pid, displayName: pid } : null, name: pid || 'guest', meta: {}, phase: 'live', ready: true, level: 1, mv: {}, pos: { x: 0, y: 0, z: 0 }, buckets: { '*': { take: () => true } }, known: new Set(), onMsg() {} };
      ws.on('message', c.onMsg); hub.conns.set(c.id, c); for (const fn of [...joins]) fn(c);
      c.frame = (m) => ws.emit('message', Buffer.from(typeof m === 'string' ? m : JSON.stringify(m)), false);
      /** An action a moment later (600 ms, no tick): the per-socket and per-holder rate buckets have refilled. */
      c.act = (m) => { t += 600; c.frame(m); };
      c.of = (type) => c.inbox.filter((m) => m.t === type);
      c.last = (type) => c.of(type).at(-1);
      c.result = (req) => c.of('errand_result').filter((m) => m.req === req).at(-1);
      /** A teleport to (x - 10, z), then 10 m on foot to (x, z): on foot, walked since the teleport. */
      c.walkTo = (x, z) => {
        c.mv.lastTpAt = ++tpSeq; c.pos = { x: x - 10, y: 0, z }; t += 100; w.tick();
        c.pos = { x, y: 0, z }; t += 100; w.tick();
      };
      /** A teleport straight to (x, z), no walking after it. */
      c.teleportTo = (x, z) => { c.mv.lastTpAt = ++tpSeq; c.pos = { x, y: 0, z }; t += 100; w.tick(); };
      c.toProf = (profId) => { const p = profSpotById(profId); c.walkTo(p.x, p.z); };
      c.hello = () => { c.frame({ t: 'errand_hello' }); return c.last('errand_state'); };
      c.accept = (profId, slot, { day = errandDayKey(t), errandId, req = rid() } = {}) => {
        const id = errandId ?? dailyErrandsFor(profId, errandDayKey(t), { huntEnabled: !!hub.hunt })[slot].id;
        c.act({ t: 'errand_accept', req, profId, slot, day, errandId: id });
        return c.result(req);
      };
      c.handin = (profId, giverId, errandId, req = rid()) => { c.act({ t: 'errand_handin', req, profId, giverId, errandId }); return c.result(req); };
      c.abandon = (profId, req = rid()) => { c.act({ t: 'errand_abandon', req, profId }); return c.result(req); };
      c.frame({ t: 'year_hello' });
      c.frame({ t: 'econ_hello' });
      return c;
    },
    close(c) { c.ws.readyState = 3; hub.conns.delete(c.id); c.ws.emit('close'); },
  };
  w.boot();
  if (opts.errands !== false) w.attach(opts.errandOpts || {});
  return w;
}

/** Stand at the destination of an active deliver_place / check errand until it counts (the dwell, on ticks). */
function arrive(w, c, spec) {
  c.walkTo(spec.destX, spec.destZ);
  for (let i = 0; i < Math.ceil(ERRAND_DWELL_MS / ARRIVAL_SCAN_MS) + 3; i++) w.pass(ARRIVAL_SCAN_MS);
}

/** Today's offer of a kind: [profId, slot, offer], or null. */
function offerOfKind(day, kind, { huntEnabled = true, not = [] } = {}) {
  for (const pid of PROF_IDS) {
    if (not.includes(pid)) continue;
    const list = dailyErrandsFor(pid, day, { huntEnabled });
    for (const o of list) if (o.kind === kind) return [pid, o.slot, o];
  }
  return null;
}

/** A Reno day (from T0 on) whose offers satisfy pred(day). -> start ms (10:00 Reno that day) */
function dayWhere(pred) {
  for (let i = 0; i < 400; i++) {
    const at = T0 + i * DAY;
    if (pred(errandDayKey(at))) return at;
  }
  throw new Error('no such day');
}

/** Accept, do and hand in one offer of today, whatever its kind. -> the hand-in's result */
function complete(w, c, profId, slot) {
  const day = errandDayKey(w.t);
  const offer = dailyErrandsFor(profId, day, { huntEnabled: !!w.hub.hunt })[slot];
  c.toProf(profId);
  const a = c.accept(profId, slot);
  assert.equal(a.ok, true, `accept ${profId}/${slot}: ${JSON.stringify(a)}`);
  let at = profId;
  if (offer.kind === 'deliver_prof') at = offer.targetProfId;
  if (offer.kind === 'deliver_place' || offer.kind === 'check') arrive(w, c, offer);
  if (offer.kind === 'bring') w.finds(c.account?.pid || `guest:${c.id}`, offer.findKind, 2 + (w.hunt.itemCount(c, offer.findKind) || 0));
  c.toProf(at);
  return c.handin(at, profId, offer.id);
}

/** Every free Bag slot taken (stack-1 pieces until one lands in Pending). */
function fillBag(w, holderId) {
  for (let i = 0; i < 1000; i++) {
    const r = adjust(w.s, w.e.store, holderId, { kind: 'wear.top.sierra-dusk', qty: 1 }, 'fill');
    assert.equal(r.ok, true, JSON.stringify(r));
    if (r.pending) return;
  }
  throw new Error('the Bag never filled');
}

const errandRows = (w, table, holderId) => w.db.prepare(`SELECT * FROM ${table} WHERE holder = ? ORDER BY 1, 2, 3`).all(holderId);

// ---------------------------------------------------------------------------------------------------------------

test('the switch: off unless PROF_ERRANDS=1 with YEAR and ECON; off attaches nothing and creates no table', () => {
  assert.equal(isProfErrandsEnabled({}), false);
  assert.equal(isProfErrandsEnabled({ PROF_ERRANDS: '0' }), false);
  assert.equal(isProfErrandsEnabled({ PROF_ERRANDS: 'on' }), true);
  assert.equal(isProfErrandsEnabled(process.env), /^(1|true|yes|on)$/i.test(String(process.env.PROF_ERRANDS || '').trim()));
  const w = world({ errands: false });
  try {
    assert.equal(attachErrands(w.hub, {}), null);
    assert.equal(attachErrands(w.hub, { PROF_ERRANDS: '1' }), null, 'ECON_ENABLED is needed too');
    assert.equal(attachErrands({ ...w.hub, year: null }, { PROF_ERRANDS: '1', ECON_ENABLED: '1' }), null, 'YEAR is needed');
    assert.equal(w.hub.errands, undefined);
    assert.equal(w.db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE 'errand%'").get().n, 0);
    const c = w.tab(null);
    c.frame({ t: 'errand_hello' });
    assert.equal(c.inbox.filter((m) => String(m.t).startsWith('errand_')).length, 0, 'no errand frame is answered');
    assert.equal(w.e.store.errandHooksSet, false);
  } finally { w.end(); }
});

test('PROF_ERRANDS=0 on the real hub: every errand_* type is answered err disabled with zero violation score', async (t) => {
  const srv = await startServer(t);
  const a = client(srv);
  await a.welcome;
  for (const type of ERRAND_TYPES_FALLBACK) {
    a.send({ t: type, req: 'abcdefgh12', profId: 'hub-prof-eng' });
    const e = await a.next((f) => f.t === 'err' && f.m === type);
    assert.equal(e.code, 'disabled');
  }
  await sleep(50);
  const conn = [...srv.hub.conns.values()][0];
  assert.ok(conn, 'still connected');
  assert.equal(conn.vscore || 0, 0, 'no violation score');
  await a.close();
});

test('hello: cfg and the whole state; five professors with three offers each; schema created once', () => {
  const w = world();
  try {
    assert.deepEqual(errandSchemaStatus(w.db), { state: 'ok' });
    assert.equal(w.db.prepare("SELECT v FROM errand_meta WHERE k = 'schema_id'").get().v, ERRAND_SCHEMA_ID);
    const h = w.account('p-hello');
    const c = w.tab('p-hello');
    const st = c.hello();
    const cfg = c.last('errand_cfg');
    assert.deepEqual({ ...cfg, now: 0 }, { t: 'errand_cfg', on: true, v: 1, now: 0, day: errandDayKey(w.t) });
    assert.equal(st.who, 'student');
    assert.equal(st.day, errandDayKey(w.t));
    assert.equal(st.paidCap, ERRAND_PAID_WB_PER_DAY);
    assert.equal(st.paidToday, 0);
    assert.deepEqual(Object.keys(st.offers).sort(), [...PROF_IDS].sort());
    for (const pid of PROF_IDS) {
      assert.equal(st.offers[pid].length, 3);
      assert.deepEqual(st.offers[pid].map((o) => o.errandId), dailyErrandsFor(pid, st.day).map((o) => o.id));
    }
    assert.deepEqual(st.active, []);
    assert.ok(Number.isInteger(h));
    // a second attach on the same database finds the schema and writes nothing new
    w.detach();
    assert.ok(w.attach());
    assert.deepEqual(errandSchemaStatus(w.db), { state: 'ok' });
  } finally { w.end(); }
});

test('a schema that is not ours is refused at open, nothing written', () => {
  const w = world({ errands: false });
  try {
    w.db.exec('CREATE TABLE errand_active (x INTEGER)');
    assert.throws(() => openErrandStore({ yearStore: w.s }), ErrandSchemaError);
    assert.equal(w.attach(), null, 'the module stays off');
    assert.equal(w.db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE 'errand%'").get().n, 1);
  } finally { w.end(); }
});

test('deliver_prof: the parcel lands in the Bag on accept and leaves it at the recipient; XP, +5 WB, deed, done row', () => {
  const w = world();
  try {
    const h = w.account('p-dp');
    const c = w.tab('p-dp');
    c.hello();
    const day = errandDayKey(w.t);
    const giver = 'hub-prof-eng';
    const offer = dailyErrandsFor(giver, day)[0];
    assert.equal(offer.kind, 'deliver_prof');
    c.toProf(giver);
    const a = c.accept(giver, 0);
    assert.deepEqual({ ...a, req: null }, { t: 'errand_result', req: null, ok: true, act: 'accept', errandId: offer.id, giverId: giver, itemKind: offer.itemKind });
    const parcel = w.items(h, offer.itemKind);
    assert.equal(parcel.length, 1);
    assert.equal(parcel[0].place, 'bag');
    assert.equal(Number(parcel[0].bound), 1);
    assert.equal(itemById(offer.itemKind).category, 'quest');
    assert.equal(w.ledger(h, 'errand_item').length, 1);
    const st = c.last('errand_state');
    assert.equal(st.active.length, 1);
    assert.equal(st.active[0].profId, offer.targetProfId);
    assert.equal(st.active[0].ready, true);
    // handing in at the giver is the wrong professor
    assert.equal(c.handin(giver, giver, offer.id).code, 'wrong_prof');
    c.toProf(offer.targetProfId);
    const before = w.wb(h);
    const xp0 = w.s.stateOf(h).totalXp;
    const r = c.handin(offer.targetProfId, giver, offer.id);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.act, 'handin');
    assert.equal(r.xp, offer.xp);
    assert.equal(r.silver, ERRAND_WB_PER_ERRAND);
    assert.equal(r.bookKind, null);
    assert.equal(w.wb(h), before + 5);
    assert.equal(w.items(h, offer.itemKind).length, 0, 'the parcel is gone');
    assert.ok(w.s.hasDeed(h, `pe:${day}:${giver}:0`));
    assert.ok(w.s.stateOf(h).totalXp >= xp0 + r.xp);
    const done = errandRows(w, 'errand_done', h);
    assert.equal(done.length, 1);
    assert.equal(done[0].paid_day, day);
    assert.equal(Number(done[0].silver), 5);
    assert.deepEqual(errandRows(w, 'errand_active', h), []);
    assert.ok(c.of('year_state').length > 0, 'YEAR state pushed after XP');
    assert.ok(c.of('econ_state').length > 0);
    // the same offer again: already done
    c.toProf(giver);
    assert.equal(c.accept(giver, 0).code, 'already_done');
    assert.deepEqual(c.last('errand_state').doneToday, [{ profId: giver, slot: 0, errandId: offer.id }]);
    w.clean();
  } finally { w.end(); }
});

test('deliver_place: not_arrived before the dwell; leaving before 2 s resets it; 2 s on foot arrives; hand-in at the giver', () => {
  const start = dayWhere((d) => !!offerOfKind(d, 'deliver_place'));
  const w = world({ start });
  try {
    const h = w.account('p-dl');
    const c = w.tab('p-dl');
    c.hello();
    const [giver, slot, offer] = offerOfKind(errandDayKey(w.t), 'deliver_place');
    c.toProf(giver);
    assert.equal(c.accept(giver, slot).ok, true);
    assert.equal(c.handin(giver, giver, offer.id).code, 'not_arrived');
    // at the destination for less than the dwell, then away: nothing
    c.walkTo(offer.destX, offer.destZ);
    w.pass(ARRIVAL_SCAN_MS); w.pass(ARRIVAL_SCAN_MS); w.pass(ARRIVAL_SCAN_MS);
    c.walkTo(offer.destX + 300, offer.destZ + 300);
    w.pass(ARRIVAL_SCAN_MS);
    c.walkTo(offer.destX, offer.destZ);
    w.pass(ARRIVAL_SCAN_MS); w.pass(ARRIVAL_SCAN_MS);
    assert.equal(errandRows(w, 'errand_active', h)[0].arrived_at, null, 'the dwell started again');
    assert.equal(c.of('errand_event').length, 0);
    // flying over it never counts
    c.meta.broom = true;
    for (let i = 0; i < 12; i++) w.pass(ARRIVAL_SCAN_MS);
    assert.equal(errandRows(w, 'errand_active', h)[0].arrived_at, null, 'not on foot');
    c.meta.broom = false;
    const ledger0 = w.db.prepare('SELECT COUNT(*) AS n FROM econ_ledger').get().n;
    arrive(w, c, offer);
    const ev = c.last('errand_event');
    assert.deepEqual(ev, { t: 'errand_event', kind: 'arrived', giverId: giver, errandId: offer.id, place: offer.destLabel });
    assert.equal(c.of('errand_event').length, 1, 'once');
    assert.ok(errandRows(w, 'errand_active', h)[0].arrived_at != null);
    assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM econ_ledger').get().n, ledger0, 'the arrival writes nothing to the economy');
    assert.equal(c.last('errand_state').active[0].ready, true);
    assert.equal(w.items(h, offer.itemKind).length, 1, 'the parcel stays in the Bag until the hand-in');
    c.toProf(giver);
    const r = c.handin(giver, giver, offer.id);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.xp, offer.xp);
    assert.equal(w.items(h, offer.itemKind).length, 0);
    w.clean();
  } finally { w.end(); }
});

test('check: arrival then report back; no parcel; a dwell over 2 s on another tab of the holder counts too', () => {
  const start = dayWhere((d) => !!offerOfKind(d, 'check'));
  const w = world({ start });
  try {
    const h = w.account('p-ck');
    const c = w.tab('p-ck');
    const c2 = w.tab('p-ck');
    c.hello(); c2.hello();
    const [giver, slot, offer] = offerOfKind(errandDayKey(w.t), 'check');
    c.toProf(giver);
    const a = c.accept(giver, slot);
    assert.equal(a.ok, true);
    assert.equal(a.itemKind, null);
    assert.equal(w.ledger(h, 'errand_item').length, 0);
    arrive(w, c2, offer);
    assert.equal(c.last('errand_event')?.kind, 'arrived', 'every tab hears it');
    c.toProf(giver);
    const r = c.handin(giver, giver, offer.id);
    assert.equal(r.ok, true);
    assert.equal(r.silver, 5);
    w.clean();
  } finally { w.end(); }
});

test('bring: hunt_off, need_finds, then two finds of one kind taken; a failing year write returns them', () => {
  const w = world();
  try {
    const h = w.account('p-br');
    const c = w.tab('p-br');
    c.hello();
    const [giver, slot, offer] = offerOfKind(errandDayKey(w.t), 'bring');
    c.toProf(giver);
    assert.equal(c.accept(giver, slot).ok, true);
    assert.equal(c.last('errand_state').active[0].ready, false);
    assert.equal(c.handin(giver, giver, offer.id).code, 'need_finds');
    w.finds('p-br', offer.findKind, 1);
    assert.equal(c.handin(giver, giver, offer.id).code, 'need_finds');
    assert.equal(w.huntCalls.take.length, 0, 'nothing taken while short');
    w.finds('p-br', offer.findKind, 3);
    // the hunt is off at hand-in time
    const hunt = w.hub.hunt;
    w.hub.hunt = null;
    assert.equal(c.handin(giver, giver, offer.id).code, 'hunt_off');
    w.hub.hunt = hunt;
    // a year.sqlite write that throws: the finds come back, nothing else changed
    const grant = w.s.grantDeedInTx;
    w.s.grantDeedInTx = () => { throw new Error('disk on fire'); };
    const ledger0 = w.db.prepare('SELECT COUNT(*) AS n FROM econ_ledger').get().n;
    const bad = c.handin(giver, giver, offer.id);
    w.s.grantDeedInTx = grant;
    assert.equal(bad.ok, false);
    assert.equal(bad.code, 'internal');
    assert.equal(w.bag('p-br')[offer.findKind], 3, 'taken and returned');
    assert.deepEqual(w.huntCalls.ret, [{ kind: offer.findKind, n: 2 }]);
    assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM econ_ledger').get().n, ledger0);
    assert.equal(errandRows(w, 'errand_active', h).length, 1);
    // a refusal after the take (the reward write refused) returns them too
    const reward = w.e.store.errandRewardInTx;
    w.e.store.errandRewardInTx = () => ({ ok: false, code: 'nope' });
    assert.equal(c.handin(giver, giver, offer.id).code, 'nope');
    w.e.store.errandRewardInTx = reward;
    assert.equal(w.bag('p-br')[offer.findKind], 3);
    assert.equal(w.huntCalls.ret.length, 2);
    assert.equal(w.s.hasDeed(h, `pe:${errandDayKey(w.t)}:${giver}:${slot}`), false, 'the deed rolled back with it');
    assert.equal(c.last('errand_state').active[0].ready, true);
    const req = rid();
    const r = c.handin(giver, giver, offer.id, req);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.xp, 30);
    assert.equal(w.bag('p-br')[offer.findKind], 1);
    // the replay of a committed hand-in takes nothing again
    const takes = w.huntCalls.take.length;
    const again = c.handin(giver, giver, offer.id, req);
    assert.deepEqual({ ...again }, { ...r });
    assert.equal(w.huntCalls.take.length, takes);
    assert.equal(w.bag('p-br')[offer.findKind], 1);
    w.clean();
  } finally { w.end(); }
});

test('bring falls back to a second deliver_prof when the hunt is off', () => {
  const w = world({ hunt: false });
  try {
    w.account('p-nohunt');
    const c = w.tab('p-nohunt');
    const st = c.hello();
    for (const pid of PROF_IDS) {
      assert.equal(st.offers[pid][2].kind, 'deliver_prof');
      assert.notEqual(st.offers[pid][2].errandId, st.offers[pid][0].errandId);
    }
  } finally { w.end(); }
});

test('several hand-ins at one professor: two deliveries addressed to B and B\'s own, each by (profId, giverId, errandId)', () => {
  let pick = null;
  const start = dayWhere((d) => {
    for (const b of PROF_IDS) {
      const senders = PROF_IDS.filter((a) => a !== b && dailyErrandsFor(a, d)[0].targetProfId === b);
      if (senders.length >= 2) { pick = { b, senders: senders.slice(0, 2) }; return true; }
    }
    return false;
  });
  const w = world({ start });
  try {
    const h = w.account('p-multi');
    const c = w.tab('p-multi');
    c.hello();
    const day = errandDayKey(w.t);
    const { b, senders: [a1, a2] } = pick;
    const o1 = dailyErrandsFor(a1, day)[0], o2 = dailyErrandsFor(a2, day)[0];
    const own = dailyErrandsFor(b, day)[2]; // bring
    assert.equal(own.kind, 'bring');
    c.toProf(a1); assert.equal(c.accept(a1, 0).ok, true);
    c.toProf(a2); assert.equal(c.accept(a2, 0).ok, true);
    c.toProf(b); assert.equal(c.accept(b, 2).ok, true);
    w.finds('p-multi', own.findKind, 2);
    c.toProf(b);
    const st = c.hello();
    assert.equal(st.active.length, 3);
    assert.equal(st.active.filter((x) => x.profId === b && x.ready).length, 3, 'three ready hand-ins at B');
    // a mismatched errand id for a giver: not_active, nothing written
    assert.equal(c.handin(b, a1, o2.id).code, 'not_active');
    const r2 = c.handin(b, a2, o2.id);
    assert.equal(r2.ok, true); assert.equal(r2.giverId, a2);
    const r0 = c.handin(b, b, own.id);
    assert.equal(r0.ok, true); assert.equal(r0.giverId, b);
    const r1 = c.handin(b, a1, o1.id);
    assert.equal(r1.ok, true); assert.equal(r1.giverId, a1);
    assert.deepEqual(errandRows(w, 'errand_active', h), []);
    assert.equal(errandRows(w, 'errand_done', h).length, 3);
    assert.equal(w.wb(h), 15);
    w.clean();
  } finally { w.end(); }
});

test('midnight: a stale accept is refused; an active errand survives the day change; the paid cap counts the hand-in day', () => {
  // 23:50 Reno
  const start = T0 + (13 * 60 + 50) * 60_000;
  const w = world({ start });
  try {
    const h = w.account('p-mid');
    const c = w.tab('p-mid');
    c.hello();
    const day1 = errandDayKey(w.t);
    const giver = 'hub-prof-arts';
    c.toProf(giver);
    // a wrong errand id for the slot, and a day that is not today: stale
    const other = dailyErrandsFor(giver, day1)[1].id;
    assert.equal(c.accept(giver, 0, { errandId: other }).code, 'stale');
    assert.equal(c.accept(giver, 0, { day: '2026-12-01' }).code, 'stale');
    // three paid hand-ins on day 1, a fourth accepted on day 1 and still active
    const done = [];
    for (const pid of ['hub-prof-eng', 'hub-prof-sci', 'hub-prof-biz']) {
      w.finds('p-mid', dailyErrandsFor(pid, day1)[2].findKind, 2);
      const r = complete(w, c, pid, 2);
      assert.equal(r.ok, true); done.push(r);
    }
    assert.deepEqual(done.map((r) => r.silver), [5, 5, 5]);
    c.toProf(giver);
    const o = dailyErrandsFor(giver, day1)[0];
    assert.equal(c.accept(giver, 0).ok, true);
    const pushes = c.of('errand_state').length;
    // midnight passes
    w.at(T0 + DAY - 60_000 + 8 * 3_600_000 - 8 * 3_600_000); // still day 1 (T0 is 10:00, + 14 h - 1 min)
    w.at(T0 + 14 * 3_600_000 + 60_000); // 00:01 Reno, day 2
    w.tick();
    const day2 = errandDayKey(w.t);
    assert.notEqual(day2, day1);
    assert.ok(c.of('errand_state').length > pushes, 'a fresh state at midnight');
    assert.equal(c.last('errand_state').day, day2);
    assert.equal(c.last('errand_state').active.length, 1, 'the errand is still active');
    // an accept for yesterday's offer is stale now
    c.toProf('hub-prof-life');
    assert.equal(c.accept('hub-prof-life', 0, { day: day1, errandId: dailyErrandsFor('hub-prof-life', day1)[0].id }).code, 'stale');
    c.toProf(o.targetProfId);
    const r = c.handin(o.targetProfId, giver, o.id);
    assert.equal(r.ok, true);
    assert.equal(r.silver, 5, 'paid on the hand-in day');
    const row = errandRows(w, 'errand_done', h).find((x) => x.prof_id === giver);
    assert.equal(row.day, day1);
    assert.equal(row.paid_day, day2);
    assert.ok(w.s.hasDeed(h, `pe:${day1}:${giver}:0`));
    w.clean();
  } finally { w.end(); }
});

test('caps and guards: max_active, prof_busy, bag_full, replay, too_far, teleport without walking, flying, visitor', () => {
  const w = world();
  try {
    const h = w.account('p-cap');
    const c = w.tab('p-cap');
    c.hello();
    const day = errandDayKey(w.t);
    // too far: 17 m from the professor
    const ada = profSpotById('hub-prof-eng');
    c.walkTo(ada.x + 17, ada.z);
    assert.equal(c.accept('hub-prof-eng', 0).code, 'too_far');
    // teleported to the spot, no walk since: must_walk
    c.teleportTo(ada.x, ada.z);
    assert.equal(c.accept('hub-prof-eng', 0).code, 'must_walk');
    // on a broom: must_walk
    c.walkTo(ada.x, ada.z);
    c.meta.broom = true;
    assert.equal(c.accept('hub-prof-eng', 0).code, 'must_walk');
    c.meta.broom = false;
    // replay: the same req twice is one accept
    const req = rid();
    const a1 = c.accept('hub-prof-eng', 0, { req });
    assert.equal(a1.ok, true);
    const a2 = c.accept('hub-prof-eng', 0, { req });
    assert.deepEqual(a2, a1);
    assert.equal(w.ledger(h, 'errand_item').length, 1, 'one parcel');
    // one per professor
    assert.equal(c.accept('hub-prof-eng', 1).code, 'prof_busy');
    // three across all professors
    c.toProf('hub-prof-sci'); assert.equal(c.accept('hub-prof-sci', 0).ok, true);
    c.toProf('hub-prof-biz'); assert.equal(c.accept('hub-prof-biz', 0).ok, true);
    c.toProf('hub-prof-arts'); assert.equal(c.accept('hub-prof-arts', 0).code, 'max_active');
    assert.equal(errandRows(w, 'errand_active', h).length, ERRAND_MAX_ACTIVE);
    // abandon frees a place and takes the parcel back
    c.toProf('hub-prof-biz');
    const kind = dailyErrandsFor('hub-prof-biz', day)[0].itemKind;
    const ab = c.abandon('hub-prof-biz');
    assert.deepEqual({ ...ab, req: null }, { t: 'errand_result', req: null, ok: true, act: 'abandon', errandId: dailyErrandsFor('hub-prof-biz', day)[0].id, giverId: 'hub-prof-biz', itemKind: kind });
    assert.equal(w.items(h, kind).length, 0);
    assert.deepEqual(w.ledger(h, 'errand_item').filter((r) => r.item_kind === kind).map((r) => Number(r.qty_delta)), [1, -1]);
    assert.equal(c.abandon('hub-prof-biz').code, 'not_active');
    // bag full: every free slot taken
    fillBag(w, h);
    c.toProf('hub-prof-arts');
    assert.equal(c.accept('hub-prof-arts', 0).code, 'bag_full');
    assert.equal(w.items(h, dailyErrandsFor('hub-prof-arts', day)[0].itemKind).length, 0, 'never into Pending');
    assert.equal(errandRows(w, 'errand_active', h).length, 2);
    // a malformed frame: bad_req, never a crash
    c.act({ t: 'errand_accept', req: 'short', profId: 'hub-prof-arts', slot: 0, day, errandId: 'x' });
    assert.equal(c.last('errand_result').code, 'bad_req');
    c.act({ t: 'errand_accept', req: rid(), profId: 'hub-prof-arts', slot: 0, day, errandId: dailyErrandsFor('hub-prof-arts', day)[0].id, extra: 1 });
    assert.equal(c.last('errand_result').code, 'bad_req');
    c.act({ t: 'errand_hello', x: 1 });
    assert.equal(c.last('err').code, 'bad_errand');
    c.act(JSON.stringify({ t: 'errand_abandon', req: rid(), profId: 'hub-prof-eng', pad: 'x'.repeat(300) }));
    assert.equal(c.last('errand_result').code, 'bad_req', 'over 256 bytes');
    // rate: a burst over the per-socket bucket
    for (let i = 0; i < 8; i++) c.frame({ t: 'errand_abandon', req: rid(), profId: 'hub-prof-life' });
    assert.ok(c.of('errand_result').some((m) => m.code === 'rate'));
    w.clean();
  } finally { w.end(); }
});

test('visitors cannot accept, and can still abandon an errand they hold', () => {
  const w = world();
  try {
    const h = w.account('p-vis');
    const c = w.tab('p-vis');
    c.hello();
    c.toProf('hub-prof-eng');
    assert.equal(c.accept('hub-prof-eng', 0).ok, true);
    c.visitor = true;
    w.authChanged(c);
    assert.equal(c.last('errand_state').who, 'visitor');
    c.toProf('hub-prof-sci');
    const r = c.accept('hub-prof-sci', 0);
    assert.equal(r.code, 'visitor');
    assert.equal(errandRows(w, 'errand_active', h).length, 1, 'nothing written');
    const ab = c.abandon('hub-prof-eng');
    assert.equal(ab.ok, true);
    assert.deepEqual(errandRows(w, 'errand_active', h), []);
    w.clean();
  } finally { w.end(); }
});

test('WB daily cap: the first 3 hand-ins of a Reno day pay +5 each, the 4th to 15th pay 0 WB with XP', () => {
  const w = world();
  try {
    const h = w.account('p-15');
    const c = w.tab('p-15');
    c.hello();
    const day = errandDayKey(w.t);
    const results = [];
    for (const pid of PROF_IDS) for (const slot of [0, 1, 2]) results.push(complete(w, c, pid, slot));
    assert.equal(results.length, 15);
    for (const r of results) assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(results.map((r) => r.silver), [5, 5, 5, ...Array(12).fill(0)]);
    // XP per errand (an undeclared holder's XP stops at YEAR's payable cap): never above the errand's own
    assert.ok(results.every((r) => r.xp >= 0 && r.xp <= 50));
    assert.ok(results.reduce((s, r) => s + r.xp, 0) > 0);
    assert.equal(w.wb(h), 15);
    assert.equal(c.last('errand_state').paidToday, 3);
    assert.equal(errandRows(w, 'errand_done', h).length, 15);
    const rewards = w.ledger(h, 'errand_reward');
    assert.equal(rewards.length, 15);
    assert.equal(rewards.filter((r) => Number(r.silver_delta) > 0).length, 3);
    assert.ok(rewards.every((r) => r.note.startsWith(`${day}|${day}|hub-prof-`)));
    assert.equal(c.last('errand_state').doneToday.length, 15);
    w.clean();
  } finally { w.end(); }
});

test('a forced Skill Book: bound, from the giver\'s departments, Pending when the Bag is full; never sold or listed', () => {
  const w = world();
  try {
    const h = w.account('p-book');
    const c = w.tab('p-book');
    c.hello();
    w.rollBook = true;
    const r = complete(w, c, 'hub-prof-sci', 2);
    assert.equal(r.ok, true);
    assert.ok(r.bookKind, 'a book');
    const course = courseOfBook(r.bookKind);
    assert.ok(['math', 'geology'].includes(itemById(r.bookKind).deptId), `${r.bookKind} from math or geology (${course})`);
    assert.equal(r.bookPending, false);
    const row = w.items(h, r.bookKind)[0];
    assert.equal(Number(row.bound), 1);
    const reward = w.ledger(h, 'errand_reward').at(-1);
    assert.equal(Number(reward.qty_delta), 1);
    assert.equal(reward.item_kind, r.bookKind);
    assert.equal(Number(reward.silver_delta), 5);
    // the counter and the market refuse it
    const sell = w.e.store.counterSell(h, r.bookKind, 1, errandDayKey(w.t));
    assert.equal(sell.ok, false);
    const list = w.e.store.list(h, Number(row.id), 1, 50, { sellerName: 'p-book' });
    assert.equal(list.ok, false);
    assert.equal(list.code, 'bound');
    // a full Bag: the next book goes to Pending
    fillBag(w, h);
    const r2 = complete(w, c, 'hub-prof-eng', 2);
    assert.equal(r2.ok, true);
    assert.ok(r2.bookKind);
    assert.equal(itemById(r2.bookKind).deptId, 'cse');
    assert.equal(r2.bookPending, true);
    assert.equal(w.items(h, r2.bookKind).find((x) => x.place === 'pending')?.place, 'pending');
    w.clean();
  } finally { w.end(); }
});

test('the book pick: an enrolled course of the giver\'s departments first, else an unlocked one, else Tier 1', () => {
  const w = world();
  try {
    const h = w.account('p-pick');
    const es = w.e.store;
    // undeclared, nothing done: unlocked courses of the departments are the Tier 1 ones
    assert.equal(w.s.tx(() => es.chooseErrandBookInTx(h, ['cse'], () => 0)), 'book.cse-1');
    assert.equal(w.s.tx(() => es.chooseErrandBookInTx(h, ['math', 'geology'], () => 1)), 'book.math-1');
    assert.equal(w.s.tx(() => es.chooseErrandBookInTx(h, ['math', 'geology'], () => 0)), 'book.geology-1');
    // declared and enrolled in geology-1: that course
    w.s.grantDeed(h, 'q:test-level', 5000, 0, w.t);
    assert.equal(w.s.declareDepartment(h, 'geology', 5, w.t).ok, true);
    assert.equal(es.enrol(h, 'geology-1').ok, true);
    for (let i = 0; i < 5; i++) assert.equal(w.s.tx(() => es.chooseErrandBookInTx(h, ['math', 'geology'], () => i % 2)), 'book.geology-1');
    assert.equal(w.s.tx(() => es.chooseErrandBookInTx(h, ['nope'], () => 0)), null);
  } finally { w.end(); }
});

test('quest parcels: destroy refused while the errand is active and the module attached; allowed after it detaches; admin grant refused', () => {
  const w = world();
  try {
    const h = w.account('p-q');
    const c = w.tab('p-q');
    c.hello();
    c.toProf('hub-prof-eng');
    assert.equal(c.accept('hub-prof-eng', 0).ok, true);
    const kind = dailyErrandsFor('hub-prof-eng', errandDayKey(w.t))[0].itemKind;
    const row = w.items(h, kind)[0];
    assert.equal(w.e.store.destroy(h, Number(row.id), 1).code, 'quest_item');
    assert.equal(w.items(h, kind).length, 1);
    // an admin grant of a quest item is refused (an orphan parcel)
    const g = adjust(w.s, w.e.store, h, { kind: ERRAND_ITEM_IDS[0], qty: 1 }, 'test');
    assert.deepEqual(g, { ok: false, code: 'quest_item' });
    // rollback: PROF_ERRANDS off (module detached) leaves a parcel that destroy clears
    w.detach();
    assert.equal(w.e.store.errandHooksSet, false);
    const d = w.e.store.destroy(h, Number(row.id), 1);
    assert.equal(d.ok, true);
    assert.equal(w.items(h, kind).length, 0);
    assert.deepEqual(w.e.store.checkInvariants(), []);
    // a parcel with no active errand (an orphan) is destroyable while attached too
    w.attach();
    assert.equal(w.e.store.errandHooksSet, true);
    c.toProf('hub-prof-sci');
    assert.equal(c.accept('hub-prof-sci', 0).ok, true);
    const k2 = dailyErrandsFor('hub-prof-sci', errandDayKey(w.t))[0].itemKind;
    w.db.prepare('DELETE FROM errand_active WHERE holder = ?').run(h);
    assert.equal(w.e.store.destroy(h, Number(w.items(h, k2)[0].id), 1).ok, true);
  } finally { w.end(); }
});

test('ECON held then back: errand_state says closed and actions try_later; hooks come back with the economy', () => {
  const w = world();
  try {
    w.account('p-held');
    const c = w.tab('p-held');
    c.hello();
    w.e.close();
    w.hub.econ = null;
    const st = c.hello();
    assert.equal(st.who, 'closed');
    c.toProf('hub-prof-eng');
    assert.equal(c.accept('hub-prof-eng', 0).code, 'try_later');
    w.boot();
    c.frame({ t: 'econ_hello' });
    w.tick();
    assert.equal(w.e.store.errandHooksSet, true, 're-registered on the new economy');
    assert.equal(c.hello().who, 'student');
    assert.equal(c.accept('hub-prof-eng', 0).ok, true);
  } finally { w.end(); }
});

test('guest -> account merge: parcels dropped (merge_drop), active rows gone, done rows carried; the day\'s paid cap holds; a deed already there pays 0 XP', () => {
  const w = world();
  try {
    const acct = w.account('p-merge');
    const g = w.tab(null);
    g.hello();
    const gid = w.y.holderIdOf(g);
    assert.ok(gid);
    const day = errandDayKey(w.t);
    // the account accepts Prof. Ada's slot 0 first (before the merge)
    const a = w.tab('p-merge');
    a.hello();
    a.toProf('hub-prof-eng');
    assert.equal(a.accept('hub-prof-eng', 0).ok, true);
    // the guest completes two paid errands (Ada's slot 0 among them) and holds one parcel
    const r1 = complete(w, g, 'hub-prof-eng', 0);
    const r2 = complete(w, g, 'hub-prof-sci', 0);
    assert.deepEqual([r1.silver, r2.silver], [5, 5]);
    g.toProf('hub-prof-biz');
    assert.equal(g.accept('hub-prof-biz', 0).ok, true);
    const parcel = dailyErrandsFor('hub-prof-biz', day)[0].itemKind;
    assert.equal(w.items(gid, parcel).length, 1);
    // the merge (YEAR's, with ECON's merge and the errands hook in its transaction)
    assert.equal(w.s.mergeGuestToAccount(gid, acct, w.t).merged, true);
    assert.equal(w.items(gid, parcel).length, 0);
    assert.equal(w.items(acct, parcel).length, 0, 'never migrates');
    const drop = w.ledger(gid, 'merge_drop').find((r) => r.item_kind === parcel);
    assert.equal(Number(drop.qty_delta), -1);
    assert.deepEqual(errandRows(w, 'errand_active', gid), []);
    assert.deepEqual(errandRows(w, 'errand_done', gid), []);
    const carried = errandRows(w, 'errand_done', acct);
    assert.equal(carried.length, 2);
    assert.ok(carried.every((r) => r.paid_day === day && Number(r.silver) === 5));
    w.clean();
    // the account: its own Ada errand (the guest's deed is there now): completes with 0 XP and no Wolf Bucks twice
    const wb0 = w.wb(acct);
    assert.equal(wb0, 10, 'the guest\'s 10 WB arrived');
    const o = dailyErrandsFor('hub-prof-eng', day)[0];
    a.toProf(o.targetProfId);
    const ra = a.handin(o.targetProfId, 'hub-prof-eng', o.id);
    assert.equal(ra.ok, true, JSON.stringify(ra));
    assert.equal(ra.xp, 0);
    assert.equal(ra.silver, 0);
    // one more paid errand today, then the cap
    const r3 = complete(w, a, 'hub-prof-arts', 0);
    assert.equal(r3.silver, 5);
    const r4 = complete(w, a, 'hub-prof-life', 0);
    assert.equal(r4.silver, 0, 'the day\'s cap counts the guest\'s two');
    assert.equal(w.wb(acct), 15, '3 paid errands a day = 15 WB, not 25');
    w.clean();
  } finally { w.end(); }
});

test('merge past the paid cap: the guest\'s paid rows beyond the account\'s cap land with silver 0; offers stay done; invariants clean', () => {
  const w = world();
  try {
    const acct = w.account('p-cap');
    const a = w.tab('p-cap');
    a.hello();
    const day = errandDayKey(w.t);
    // the account: two paid errands on day D (+10 WB)
    assert.deepEqual([complete(w, a, 'hub-prof-eng', 0), complete(w, a, 'hub-prof-sci', 0)].map((r) => r.silver), [5, 5]);
    // a guest: two different paid errands on day D (+10 WB)
    const g = w.tab(null);
    g.hello();
    const gid = w.y.holderIdOf(g);
    assert.ok(gid);
    assert.deepEqual([complete(w, g, 'hub-prof-biz', 0), complete(w, g, 'hub-prof-arts', 0)].map((r) => r.silver), [5, 5]);
    assert.equal(w.er.store.paidCountOn(gid, day), 2);
    // the merge
    assert.equal(w.s.mergeGuestToAccount(gid, acct, w.t).merged, true);
    assert.deepEqual(errandRows(w, 'errand_done', gid), []);
    assert.equal(w.er.store.paidCountOn(acct, day), ERRAND_PAID_WB_PER_DAY);
    for (const [pid, slot] of [['hub-prof-eng', 0], ['hub-prof-sci', 0], ['hub-prof-biz', 0], ['hub-prof-arts', 0]]) {
      assert.equal(w.er.store.isDone(acct, day, pid, slot), true, `${pid}/${slot} done on the account`);
    }
    const rows = errandRows(w, 'errand_done', acct);
    assert.equal(rows.length, 4);
    const bySilver = (pid) => Number(rows.find((r) => r.prof_id === pid).silver);
    assert.deepEqual(['hub-prof-eng', 'hub-prof-sci', 'hub-prof-biz', 'hub-prof-arts'].map(bySilver), [5, 5, 5, 0],
      'the guest\'s oldest paid row fills the cap, the next lands unpaid');
    assert.deepEqual(w.er.store.checkErrandInvariants(), []);
    assert.deepEqual(w.e.store.checkInvariants(), []);
    // a fifth errand of the account on day D pays 0 WB
    const wb0 = w.wb(acct);
    const r5 = complete(w, a, 'hub-prof-life', 0);
    assert.equal(r5.ok, true, JSON.stringify(r5));
    assert.equal(r5.silver, 0);
    assert.equal(w.wb(acct), wb0);
    assert.equal(w.er.store.paidCountOn(acct, day), ERRAND_PAID_WB_PER_DAY);
    assert.deepEqual(w.er.store.checkErrandInvariants(), []);
    assert.deepEqual(w.e.store.checkInvariants(), []);
  } finally { w.end(); }
});

test('forget: econ.store.forget(holder) clears the holder\'s errand_active and errand_done rows in the same transaction; invariants clean', () => {
  const w = world();
  try {
    const acct = w.account('p-forget');
    const other = w.account('p-keep');
    const a = w.tab('p-forget');
    a.hello();
    const b = w.tab('p-keep');
    b.hello();
    const day = errandDayKey(w.t);
    assert.equal(complete(w, a, 'hub-prof-eng', 0).ok, true);
    a.toProf('hub-prof-biz');
    assert.equal(a.accept('hub-prof-biz', 0).ok, true);
    assert.equal(complete(w, b, 'hub-prof-sci', 0).ok, true);
    assert.equal(errandRows(w, 'errand_done', acct).length, 1);
    assert.equal(errandRows(w, 'errand_active', acct).length, 1);
    const r = w.e.store.forget(acct);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(errandRows(w, 'errand_active', acct), []);
    assert.deepEqual(errandRows(w, 'errand_done', acct), []);
    assert.equal(w.er.store.isDone(acct, day, 'hub-prof-eng', 0), false);
    assert.equal(errandRows(w, 'errand_done', other).length, 1, 'another holder\'s rows stay');
    assert.deepEqual(w.er.store.checkErrandInvariants(), []);
    assert.deepEqual(w.e.store.checkInvariants(), []);
  } finally { w.end(); }
});

test('a merge made while the module was off is settled when it attaches', () => {
  const w = world();
  try {
    const acct = w.account('p-late');
    const g = w.tab(null);
    g.hello();
    const gid = w.y.holderIdOf(g);
    const r1 = complete(w, g, 'hub-prof-eng', 0);
    assert.equal(r1.ok, true);
    g.toProf('hub-prof-sci');
    assert.equal(g.accept('hub-prof-sci', 0).ok, true);
    w.detach(); // PROF_ERRANDS=0
    assert.equal(w.s.mergeGuestToAccount(gid, acct, w.t).merged, true);
    assert.equal(errandRows(w, 'errand_done', gid).length, 1, 'nobody moved them');
    assert.equal(errandRows(w, 'errand_active', gid).length, 1);
    assert.equal(w.items(gid, dailyErrandsFor('hub-prof-sci', errandDayKey(w.t))[0].itemKind).length, 0, 'ECON dropped the parcel anyway');
    w.attach();
    assert.deepEqual(errandRows(w, 'errand_done', gid), []);
    assert.deepEqual(errandRows(w, 'errand_active', gid), []);
    assert.equal(errandRows(w, 'errand_done', acct).length, 1);
    assert.ok(w.logs.some((l) => l.ev === 'errand_settle' && l.guests === 1));
    w.clean();
  } finally { w.end(); }
});

test('retired errand ids: hand-in says retired, abandon still clears it and its parcel', () => {
  const w = world();
  try {
    const h = w.account('p-ret');
    const c = w.tab('p-ret');
    c.hello();
    c.toProf('hub-prof-eng');
    assert.equal(c.accept('hub-prof-eng', 0).ok, true);
    w.db.prepare("UPDATE errand_active SET errand_id = 'old-errand' WHERE holder = ?").run(h);
    assert.equal(errandById('old-errand'), null);
    assert.equal(c.handin('hub-prof-eng', 'hub-prof-eng', 'old-errand').code, 'retired');
    const st = c.last('errand_state');
    assert.equal(st.active[0].kind, null);
    assert.equal(st.active[0].ready, false);
    const ab = c.abandon('hub-prof-eng');
    assert.equal(ab.ok, true);
    assert.equal(ab.errandId, 'old-errand');
    assert.equal(w.ledger(h, 'errand_item').length, 2);
    w.clean();
  } finally { w.end(); }
});

test('invariants catch what they guard: a missing parcel, a fourth paid row, a bad reward note', () => {
  const w = world();
  try {
    const h = w.account('p-inv');
    const c = w.tab('p-inv');
    c.hello();
    c.toProf('hub-prof-eng');
    assert.equal(c.accept('hub-prof-eng', 0).ok, true);
    w.clean();
    w.db.prepare('DELETE FROM econ_items WHERE holder = ?').run(h);
    assert.ok(w.er.store.checkErrandInvariants().some((p) => p.startsWith('errand_item_missing')));
    const day = errandDayKey(w.t);
    for (const [pid, slot] of [['hub-prof-eng', 1], ['hub-prof-eng', 2], ['hub-prof-sci', 0], ['hub-prof-sci', 1]]) {
      w.db.prepare('INSERT INTO errand_done (holder, day, prof_id, slot, completed_at, paid_day, silver, xp) VALUES (?, ?, ?, ?, ?, ?, 5, 30)').run(h, day, pid, slot, w.t, day);
    }
    assert.ok(w.er.store.checkErrandInvariants().some((p) => p.startsWith('errand_paid_cap')));
    const probs = w.e.store.checkInvariants().map((p) => p.type);
    assert.ok(probs.includes('items'));
    // the store refuses an errand_reward with a bad note or too much silver, and a second row for one note
    const es = w.e.store;
    assert.equal(es.errandReward(h, { silver: 5, note: 'nope', now: w.t }).code, 'bad_args');
    assert.equal(es.errandReward(h, { silver: 6, note: `${day}|${day}|hub-prof-eng|0`, now: w.t }).code, 'bad_args');
    assert.equal(es.errandReward(h, { silver: 5, note: `${day}|${day}|hub-prof-eng|0`, now: w.t }).ok, true);
    assert.equal(es.errandReward(h, { silver: 5, note: `${day}|${day}|hub-prof-eng|0`, now: w.t }).code, 'already_paid');
    // the store's own cap: a 4th paid row of a day pays 0
    for (const s of [1, 2]) assert.equal(es.errandReward(h, { silver: 5, note: `${day}|${day}|hub-prof-biz|${s}`, now: w.t }).silver, 5);
    assert.equal(es.errandReward(h, { silver: 5, note: `${day}|${day}|hub-prof-arts|0`, now: w.t }).silver, 0);
    assert.ok(!es.checkInvariants().some((p) => p.type.startsWith('errand_reward') || p.type === 'errand_paid_cap'));
    // a hand-written bad errand_item row is caught
    w.db.prepare("INSERT INTO econ_ledger (holder, at, kind, item_kind, qty_delta) VALUES (?, ?, 'errand_item', 'book.cse-1', 2)").run(h, w.t);
    assert.ok(es.checkInvariants().some((p) => p.type === 'errand_item_row'));
  } finally { w.end(); }
});

test('sweep: rows of holders that are gone, and handed-in rows older than 60 days; never on an empty holders table', () => {
  const w = world();
  try {
    const h = w.account('p-sweep');
    const st = w.er.store;
    const day = errandDayKey(w.t);
    w.db.prepare('INSERT INTO errand_done (holder, day, prof_id, slot, completed_at, paid_day) VALUES (?, ?, ?, 0, ?, ?)').run(h, day, 'hub-prof-eng', w.t - 61 * DAY, day);
    w.db.prepare('INSERT INTO errand_done (holder, day, prof_id, slot, completed_at, paid_day) VALUES (?, ?, ?, 1, ?, ?)').run(h, day, 'hub-prof-eng', w.t, day);
    w.db.prepare('INSERT INTO errand_done (holder, day, prof_id, slot, completed_at, paid_day) VALUES (?, ?, ?, 0, ?, ?)').run(999999, day, 'hub-prof-eng', w.t, day);
    assert.equal(st.sweep(w.t), 2);
    assert.equal(errandRows(w, 'errand_done', h).length, 1);
  } finally { w.end(); }
});

test('close: the hooks come off, sockets are unwrapped, frames fall through to the hub', () => {
  const w = world();
  try {
    w.account('p-close');
    const c = w.tab('p-close');
    c.hello();
    assert.equal(w.e.store.errandHooksSet, true);
    w.er.close();
    assert.equal(w.hub.errands, null);
    assert.equal(w.e.store.errandHooksSet, false);
    const n = c.inbox.length;
    c.frame({ t: 'errand_hello' });
    assert.equal(c.inbox.length, n, 'nothing answers here (the real hub answers disabled)');
  } finally { w.end(); }
});

test('the live hub: PROF_ERRANDS=1 with YEAR and ECON answers errand_hello over a real socket', async (t) => {
  const srv = await startServer(t);
  const y = attachYear(srv.hub, { YEAR_ENABLED: '1' }, { force: true, dbFile: ':memory:', campus });
  const e = attachEcon(srv.hub, { ECON_ENABLED: '1', ECON_MARKET: '0' }, { heldRetryMs: 1e9 });
  const er = attachErrands(srv.hub, { PROF_ERRANDS: '1', ECON_ENABLED: '1' });
  t.after(() => { er?.close(); e?.close(); srv.hub.econHeld?.stop?.(); y.close(); });
  assert.ok(er);
  const a = client(srv);
  await a.welcome;
  a.send({ t: 'year_hello' });
  a.send({ t: 'econ_hello' });
  a.send({ t: 'errand_hello' });
  const cfg = await a.next((f) => f.t === 'errand_cfg');
  assert.equal(cfg.on, true);
  const st = await a.next((f) => f.t === 'errand_state');
  assert.ok(['student', 'closed'].includes(st.who));
  await until(() => [...srv.hub.conns.values()][0], 'the connection');
  assert.equal([...srv.hub.conns.values()][0].vscore || 0, 0);
  await a.close();
});
