// Santa's sleigh: ECON's API method `seasonGift(conn, pid, silver, note)` on the real ECON and academic-year modules.
// It pays only when the connection is signed in as `pid` and ECON's holder for the connection is that account (ECON's
// join step for the holder has run on this socket; the call runs it if it has not); once per holder and note; the
// holder's tabs get the state push.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { attachYear } from '../year/index.js';
import { loadYearCampus } from '../year/campus.js';
import { attachEcon } from '../econ/index.js';
import { GIFT_MAX_WB } from '../../shared/season.js';

const campus = loadYearCampus();
const start = Date.parse('2026-12-20T20:00:00Z');

function world() {
  const joins = new Set(), ticks = new Set();
  const logs = [];
  const t = start;
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE accounts (pid TEXT PRIMARY KEY, deleted INTEGER)');
  const chat = {
    add(pid) { db.prepare('INSERT OR IGNORE INTO accounts (pid, deleted) VALUES (?, NULL)').run(pid); },
    accountStatus(pid) { const r = db.prepare('SELECT deleted FROM accounts WHERE pid = ?').get(pid); return !r ? 'missing' : r.deleted ? 'deleted' : 'live'; },
    deletedPids() { return []; }, activeSanction() { return null; },
    q: { blockHas: { get: () => undefined }, blockList: { all: () => [] } },
  };
  const hub = {
    conns: new Map(), stats: { msgsIn: 0, bytesIn: 0 }, now: () => t,
    auth: { canStudy: () => true, onChange: () => () => {}, hasUnrWelcomePending: () => false, redeemUnrWelcome: () => false },
    log: (ev, data) => logs.push({ ev, ...data }), onJoin(fn) { joins.add(fn); return () => joins.delete(fn); },
    onTick(fn) { ticks.add(fn); return () => ticks.delete(fn); },
    send(conn, msg) { conn.inbox.push(msg); return true; }, broadcast() {}, setLook() {},
  };
  const y = attachYear(hub, { YEAR_ENABLED: '1', NO_DAILY_CAP: '1' }, { force: true, dbFile: ':memory:', campus, now: () => t });
  const e = attachEcon(hub, { ECON_MARKET: '0', ECON_ENABLED: '1', ECON_BOOK_GATE: '0' }, { chatStore: chat, now: () => t, heldRetryMs: 1e9 });
  return {
    y, e, hub, logs, db: y.store.db,
    end() { hub.econHeld?.stop(); e.close(); y.close(); db.close(); },
    /** A tab: signed in as `pid` or a guest (pid null); `hello` false: the socket never said hello to the year or ECON. */
    tab(pid, id, { hello = true } = {}) {
      if (pid) chat.add(pid);
      const ws = new EventEmitter(); ws.readyState = 1;
      const c = { id, ws, inbox: [], account: pid ? { pid, displayName: pid } : null, name: pid || 'guest', meta: {}, phase: 'live', ready: true, level: 1, mv: {}, pos: { x: 0, y: 0, z: 0 }, buckets: { '*': { take: () => true } }, known: new Set(), onMsg() {} };
      ws.on('message', c.onMsg); hub.conns.set(c.id, c); for (const fn of joins) fn(c);
      c.frame = (m) => ws.emit('message', Buffer.from(JSON.stringify(m)), false);
      if (hello) { c.frame({ t: 'year_hello' }); c.frame({ t: 'econ_hello' }); }
      return c;
    },
  };
}

const gifts = (w) => w.db.prepare("SELECT holder, silver_delta AS s, note FROM econ_ledger WHERE kind = 'season_gift' ORDER BY id").all()
  .map((r) => ({ holder: Number(r.holder), s: Number(r.s), note: r.note }));
const silverSeen = (c) => c.inbox.filter((m) => m.t === 'econ_state').at(-1)?.silver;

test('a signed-in account that joined ECON is paid once per day note, and its tabs see the new balance', () => {
  const w = world();
  try {
    const a = w.tab('acct-a', 'a1');
    const a2 = w.tab('acct-a', 'a2');
    const h = Number(w.y.store.account('acct-a').id);
    const before = Number(w.e.store.stateOf(h).silver);
    const pushes = a2.inbox.filter((m) => m.t === 'econ_state').length;

    assert.deepEqual(w.e.seasonGift(a, 'acct-a', 15, 'santa 2026-12-20'), { ok: true, granted: true, silver: 15 });
    assert.deepEqual(gifts(w), [{ holder: h, s: 15, note: 'santa 2026-12-20' }]);
    assert.equal(Number(w.e.store.stateOf(h).silver), before + 15);
    assert.equal(silverSeen(a), before + 15);
    assert.equal(silverSeen(a2), before + 15, 'the other tab of the account hears it');
    assert.ok(a2.inbox.filter((m) => m.t === 'econ_state').length > pushes);

    // The same day again, from either tab and with another amount: nothing more, and the ledger's amount comes back.
    assert.deepEqual(w.e.seasonGift(a, 'acct-a', 15, 'santa 2026-12-20'), { ok: true, granted: false, silver: 15 });
    assert.deepEqual(w.e.seasonGift(a2, 'acct-a', 25, 'santa 2026-12-20'), { ok: true, granted: false, silver: 15 });
    assert.equal(gifts(w).length, 1);
    assert.equal(Number(w.e.store.stateOf(h).silver), before + 15);

    // Another day is another gift.
    assert.deepEqual(w.e.seasonGift(a, 'acct-a', GIFT_MAX_WB, 'santa 2026-12-21'), { ok: true, granted: true, silver: GIFT_MAX_WB });
    assert.equal(Number(w.e.store.stateOf(h).silver), before + 15 + GIFT_MAX_WB);
    assert.deepEqual(w.e.store.checkInvariants(), []);
  } finally { w.end(); }
});

test('nobody else is paid: a guest, another account, a changed sign-in, bad amounts', () => {
  const w = world();
  try {
    const a = w.tab('acct-a', 'a1');
    const b = w.tab('acct-b', 'b1');
    const guest = w.tab(null, 'g1');
    const refused = (r) => { assert.equal(r?.ok, false); assert.equal(typeof r.code, 'string'); };

    refused(w.e.seasonGift(guest, 'acct-a', 10, 'santa 2026-12-20'));          // not signed in
    refused(w.e.seasonGift(guest, undefined, 10, 'santa 2026-12-20'));
    refused(w.e.seasonGift(guest, '', 10, 'santa 2026-12-20'));
    refused(w.e.seasonGift(b, 'acct-a', 10, 'santa 2026-12-20'));              // another account's connection
    refused(w.e.seasonGift(a, 'acct-b', 10, 'santa 2026-12-20'));              // another account's gift row
    refused(w.e.seasonGift(null, 'acct-a', 10, 'santa 2026-12-20'));
    refused(w.e.seasonGift(a, 'acct-a', 0, 'santa 2026-12-20'));
    refused(w.e.seasonGift(a, 'acct-a', GIFT_MAX_WB + 1, 'santa 2026-12-20'));
    refused(w.e.seasonGift(a, 'acct-a', 10.5, 'santa 2026-12-20'));
    refused(w.e.seasonGift(a, 'acct-a', 10, 'x'.repeat(33)));
    refused(w.e.seasonGift(a, 'acct-a', 10, ''));

    // The sign-in on the socket changed after ECON joined it as acct-a: ECON's holder is still acct-a, so neither
    // name is paid through this socket until ECON has joined it again.
    a.account = { pid: 'acct-b', displayName: 'acct-b' };
    refused(w.e.seasonGift(a, 'acct-b', 10, 'santa 2026-12-20'));
    refused(w.e.seasonGift(a, 'acct-a', 10, 'santa 2026-12-20'));

    assert.deepEqual(gifts(w), []);
    assert.deepEqual(w.e.store.checkInvariants(), []);
  } finally { w.end(); }
});

test('a signed-in socket that sent no hello frame is paid too (the call runs the join step of ECON, as any ECON request does), once', () => {
  const w = world();
  try {
    const quiet = w.tab('acct-c', 'c1', { hello: false });
    assert.deepEqual(w.e.seasonGift(quiet, 'acct-c', 10, 'santa 2026-12-20'), { ok: true, granted: true, silver: 10 });
    assert.deepEqual(w.e.seasonGift(quiet, 'acct-c', 10, 'santa 2026-12-20'), { ok: true, granted: false, silver: 10 });
    const h = Number(w.y.store.account('acct-c').id);
    assert.deepEqual(gifts(w), [{ holder: h, s: 10, note: 'santa 2026-12-20' }]);
    assert.deepEqual(w.e.store.checkInvariants(), []);
  } finally { w.end(); }
});

test('a closed ECON pays nothing', () => {
  const w = world();
  try {
    const a = w.tab('acct-a', 'a1');
    w.e.close();
    const r = w.e.seasonGift(a, 'acct-a', 10, 'santa 2026-12-20');
    assert.equal(r.ok, false);
  } finally { w.hub.econHeld?.stop(); w.y.close(); }
});
