// ECON v1: the UNR welcome. chat's one-time flag (#356: hub.auth.hasUnrWelcomePending / redeemUnrWelcome,
// in chat.sqlite) pays 100 Wolf Bucks once per signed-in account. ECON-first marker: the account's `unr_welcome` ledger
// row is written with the grant in the join's transaction; chat's flag is redeemed after the commit, best effort. A
// later join with the marker and the flag still pending redeems again and grants nothing. Guests and Visitors never get
// it; it needs ECON attached (never while held). The flags come from chat's real store here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { attachYear } from '../year/index.js';
import { loadYearCampus } from '../year/campus.js';
import { openStore as openChatStore } from '../chat/store.js';
import { attachEcon } from './index.js';
import { UNR_WELCOME_SILVER } from '../../shared/econ.js';

const campus = loadYearCampus();
const start = 1_700_000_000_000;

/** The reads ECON's reconcile makes of chat's store (the account rows), beside chat's real store for the flags. */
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

function world() {
  const joins = new Set(), ticks = new Set();
  const logs = [];
  let t = start, e;
  const cs = openChatStore({ file: ':memory:', now: () => t });
  const calls = { pending: [], redeem: [] };
  const faults = { pending: 0, redeem: 0 };
  const visitors = new Set();
  const auth = {
    // A Visitor (open sign-up, not @unr.edu) cannot study (#356's tier); everyone else here can.
    canStudy: (conn) => !visitors.has(conn?.account?.pid),
    onChange: () => () => {},
    hasUnrWelcomePending(pid) {
      calls.pending.push(pid);
      if (faults.pending > 0) { faults.pending--; throw new Error('chat.sqlite busy'); }
      return cs.hasUnrWelcomePending(pid);
    },
    redeemUnrWelcome(pid) {
      calls.redeem.push(pid);
      if (faults.redeem > 0) { faults.redeem--; throw new Error('chat.sqlite busy'); }
      return cs.redeemUnrWelcome(pid);
    },
  };
  const hub = {
    conns: new Map(), stats: { msgsIn: 0, bytesIn: 0 }, now: () => t, auth,
    log: (ev, data) => logs.push({ ev, ...data }), onJoin(fn) { joins.add(fn); return () => joins.delete(fn); },
    onTick(fn) { ticks.add(fn); return () => ticks.delete(fn); },
    send(conn, msg) { conn.inbox.push(msg); return true; }, broadcast() {}, setLook() {},
  };
  const y = attachYear(hub, { YEAR_ENABLED: '1', NO_DAILY_CAP: '1' }, { force: true, dbFile: ':memory:', campus, now: () => t });
  const chat = makeChat();
  let n = 0;
  const w = {
    y, s: y.store, db: y.store.db, hub, cs, chat, logs, calls, faults, visitors, get e() { return e; },
    tick() { for (const fn of ticks) fn(t); }, at(at) { t = at; },
    /** chat's sign-in; unr 1: an @unr.edu address (the flag, once per address). -> pid */
    signIn(emailHash, unr) {
      const r = cs.signIn({ emailHash, name: () => `Student ${++n}`, ipHash: 'ip', terms: null, tokenHash: `tok-${n}-${emailHash}`, sessionMs: 1e9, unr });
      assert.equal(r.state, 'signed_in');
      chat.add(r.row.pid);
      return r.row.pid;
    },
    holder: (pid) => Number(y.store.account(pid).id),
    boot(gate = false) { e = attachEcon(hub, { ECON_MARKET: '0', ECON_ENABLED: '1', ECON_BOOK_GATE: gate ? '1' : '0' }, { chatStore: chat, now: () => t, heldRetryMs: 1e9 }); return e; },
    off() { e?.close(); e = null; },
    end() { hub.econHeld?.stop(); e?.close(); y.close(); chat.close(); cs.db?.close?.(); },
    /** A tab: signed in as `pid`, or a guest (pid null; YEAR makes a fresh guest). */
    tab(pid, id) {
      const ws = new EventEmitter(); ws.readyState = 1;
      const c = { id, ws, inbox: [], account: pid ? { pid, displayName: pid } : null, name: pid || 'guest', meta: {}, phase: 'live', ready: true, level: 1, mv: {}, pos: { x: 0, y: 0, z: 0 }, buckets: { '*': { take: () => true } }, known: new Set(), onMsg() {} };
      ws.on('message', c.onMsg); hub.conns.set(c.id, c); for (const fn of joins) fn(c);
      c.frame = (m) => ws.emit('message', Buffer.from(JSON.stringify(m)), false);
      c.frame({ t: 'year_hello' });
      c.frame({ t: 'econ_hello' });
      return c;
    },
    close(c) { c.ws.readyState = 3; hub.conns.delete(c.id); c.ws.emit('close'); },
  };
  return w;
}

const grants = (w, h) => w.db.prepare("SELECT silver_delta AS s FROM econ_ledger WHERE holder = ? AND kind = 'unr_welcome'").all(h).map((r) => Number(r.s));
const allGrants = (w) => Number(w.db.prepare("SELECT COUNT(*) AS n FROM econ_ledger WHERE kind = 'unr_welcome'").get().n);
const lastState = (c) => c.inbox.filter((m) => m.t === 'econ_state').at(-1);

test('v1 UNR welcome: an account with the pending flag gets 100 Wolf Bucks at its join, once, and chat\'s flag is redeemed', () => {
  const w = world();
  try {
    const pid = w.signIn('unr-1', 1);
    assert.equal(w.cs.hasUnrWelcomePending(pid), true);
    w.boot();
    const c = w.tab(pid, 'tab-one');
    const h = w.holder(pid);
    console.log('DBG2', h, w.e.store.db === w.db, JSON.stringify(w.e.store.stateOf(h)?.silver), JSON.stringify(w.db.prepare('SELECT * FROM econ_wallet').all()), JSON.stringify(w.db.prepare('SELECT holder, kind, silver_delta FROM econ_ledger').all())); console.log('DBG', JSON.stringify({ calls: w.calls, logs: w.logs, id: w.e.store.holderIdentity(h), st: !!lastState(c), inbox: c.inbox.map((m) => m.t) }));
    assert.deepEqual(grants(w, h), [UNR_WELCOME_SILVER]);
    assert.equal(UNR_WELCOME_SILVER, 100);
    assert.equal(w.cs.hasUnrWelcomePending(pid), false, 'redeemed after the commit');
    assert.equal(lastState(c).silver, w.e.store.stateOf(h).silver);
    assert.ok(lastState(c).silver >= 100);
    assert.ok(w.logs.some((l) => l.ev === 'econ_unr_welcome' && l.granted && l.redeemed));
    // A later hello on the same tab: nothing more.
    c.frame({ t: 'econ_hello' });
    assert.deepEqual(grants(w, h), [100]);
  } finally { w.end(); }
});

test('v1 UNR welcome: two tabs of one account: one grant', () => {
  const w = world();
  try {
    const pid = w.signIn('unr-2', 1);
    w.boot();
    const a = w.tab(pid, 'tab-a'), b = w.tab(pid, 'tab-b');
    const h = w.holder(pid);
    assert.deepEqual(grants(w, h), [100]);
    a.frame({ t: 'econ_hello' }); b.frame({ t: 'econ_hello' });
    assert.deepEqual(grants(w, h), [100]);
    assert.equal(w.cs.hasUnrWelcomePending(pid), false);
    assert.equal(lastState(b).silver, w.e.store.stateOf(h).silver);
  } finally { w.end(); }
});

test('v1 UNR welcome: a redeem that fails after the commit: the grant stands, the flag stays pending; the next join redeems and grants nothing', () => {
  const w = world();
  try {
    const pid = w.signIn('unr-3', 1);
    w.boot();
    // Opening a tab joins twice (YEAR binds the holder, then econ_hello): every redeem fails until the fault goes.
    w.faults.redeem = 99;
    const c = w.tab(pid, 'tab-one');
    const h = w.holder(pid);
    assert.deepEqual(grants(w, h), [100]);
    assert.equal(w.cs.hasUnrWelcomePending(pid), true, 'the redeem failed');
    assert.equal(w.calls.redeem.length, 2, 'both joins tried the redeem');
    w.faults.redeem = 0;
    assert.ok(w.logs.some((l) => l.ev === 'econ_unr_welcome_err' && l.step === 'redeem'));
    assert.ok(lastState(c), 'the join itself succeeded');
    assert.equal(c.inbox.some((m) => m.t === 'econ_locked'), false);
    c.frame({ t: 'econ_hello' });
    assert.deepEqual(grants(w, h), [100], 'no second grant');
    assert.equal(w.cs.hasUnrWelcomePending(pid), false, 'redeemed by the retry');
    c.frame({ t: 'econ_hello' });
    assert.deepEqual(grants(w, h), [100]);
  } finally { w.end(); }
});

test('v1 UNR welcome: a crash between the commit and the redeem (ECON closed, booted again): the marker holds, the new join redeems and grants nothing', () => {
  const w = world();
  try {
    const pid = w.signIn('unr-4', 1);
    w.boot();
    // The process dies after the join's commit and before the redeem: here the redeem never reaches chat.
    w.faults.redeem = 99;
    const c = w.tab(pid, 'tab-one');
    const h = w.holder(pid);
    assert.deepEqual(grants(w, h), [100]);
    w.close(c);
    w.faults.redeem = 0;
    w.off();
    assert.equal(w.cs.hasUnrWelcomePending(pid), true);
    w.boot();
    w.tab(pid, 'tab-two');
    assert.deepEqual(grants(w, h), [100], 'no second grant after the restart');
    assert.equal(w.cs.hasUnrWelcomePending(pid), false);
  } finally { w.end(); }
});

test('v1 UNR welcome: a guest never gets it (chat is not asked)', () => {
  const w = world();
  try {
    w.boot();
    const g = w.tab(null, 'guest-tab');
    assert.ok(lastState(g), 'the guest joined');
    assert.equal(allGrants(w), 0);
    assert.deepEqual(w.calls.pending, []);
    assert.deepEqual(w.calls.redeem, []);
  } finally { w.end(); }
});

test('v1 UNR welcome: a Visitor (an open sign-up, not an @unr.edu address) never gets it', () => {
  const w = world();
  try {
    const pid = w.signIn('visitor-1', 0);
    w.visitors.add(pid);
    assert.equal(w.cs.hasUnrWelcomePending(pid), false);
    w.boot();
    const c = w.tab(pid, 'visitor-tab');
    assert.ok(lastState(c));
    assert.equal(allGrants(w), 0);
    assert.deepEqual(w.calls.redeem, []);
  } finally { w.end(); }
});

test('v1 UNR welcome: an account deleted and made again with the same UNR address gets no second grant', () => {
  const w = world();
  try {
    const pid = w.signIn('unr-5', 1);
    w.boot();
    const c = w.tab(pid, 'tab-one');
    assert.deepEqual(grants(w, w.holder(pid)), [100]);
    w.close(c);
    // The account is deleted (chat) and forgotten (YEAR's forget, ECON's forgetInTx removes its rows and its marker).
    w.cs.deleteAccount(pid, 'self');
    w.s.forgetAccount(pid);
    assert.equal(allGrants(w), 0, 'forgotten with the account');
    w.at(start + 40 * 86_400_000);
    const pid2 = w.signIn('unr-5', 1);
    assert.equal(w.cs.hasUnrWelcomePending(pid2), false, 'chat\'s claim on the address stops a second flag');
    w.tab(pid2, 'tab-two');
    assert.equal(allGrants(w), 0);
  } finally { w.end(); }
});

test('v1 UNR welcome: needs ECON attached: with ECON off the flag stays pending; the first join after ECON attaches pays it', () => {
  const w = world();
  try {
    const pid = w.signIn('unr-6', 1);
    const c = w.tab(pid, 'tab-off');
    assert.equal(w.cs.hasUnrWelcomePending(pid), true);
    w.close(c);
    w.boot();
    w.tab(pid, 'tab-on');
    assert.deepEqual(grants(w, w.holder(pid)), [100]);
    assert.equal(w.cs.hasUnrWelcomePending(pid), false);
  } finally { w.end(); }
});

test('v1 UNR welcome: never paid while ECON is held; the attach that completes pays it to the open tab', () => {
  const w = world();
  try {
    const pid = w.signIn('unr-9', 1);
    w.boot();
    w.off();
    // The next attach (the book gate turned on) fails at its final write and holds.
    w.db.exec("CREATE TEMP TRIGGER gate_fault BEFORE INSERT ON econ_meta WHEN NEW.k = 'gate_on_at' BEGIN SELECT RAISE(ABORT, 'gate write fault'); END");
    assert.equal(w.boot(true), null, 'held');
    assert.ok(w.hub.econHeld);
    const c = w.tab(pid, 'tab-held');
    assert.equal(allGrants(w), 0);
    assert.equal(w.cs.hasUnrWelcomePending(pid), true);
    assert.deepEqual(w.calls.redeem, []);
    w.db.exec('DROP TRIGGER gate_fault');
    const e = w.hub.econHeld.retry();
    assert.ok(e, 'the retry attached');
    assert.deepEqual(grants(w, w.holder(pid)), [100]);
    assert.equal(w.cs.hasUnrWelcomePending(pid), false);
    assert.equal(lastState(c).silver, e.store.stateOf(w.holder(pid)).silver);
    e.close();
  } finally { w.end(); }
});

test('v1 UNR welcome: a pending read that fails grants nothing and does not fail the join; the next join pays it', () => {
  const w = world();
  try {
    const pid = w.signIn('unr-7', 1);
    w.boot();
    w.faults.pending = 99;
    const c = w.tab(pid, 'tab-one');
    assert.ok(lastState(c), 'joined');
    assert.equal(allGrants(w), 0);
    assert.equal(w.cs.hasUnrWelcomePending(pid), true);
    w.faults.pending = 0;
    assert.ok(w.logs.some((l) => l.ev === 'econ_unr_welcome_err' && l.step === 'pending'));
    c.frame({ t: 'econ_hello' });
    assert.deepEqual(grants(w, w.holder(pid)), [100]);
    assert.equal(w.cs.hasUnrWelcomePending(pid), false);
  } finally { w.end(); }
});

test('v1 UNR welcome: a guest merged into the account later: the account keeps one grant (the marker is the account\'s)', () => {
  const w = world();
  try {
    const pid = w.signIn('unr-8', 1);
    w.boot();
    const g = w.tab(null, 'guest-tab');
    const gid = Number([...w.db.prepare("SELECT id FROM holders WHERE kind = 'guest'").all()].at(-1).id);
    const a = w.tab(pid, 'account-tab');
    const h = w.holder(pid);
    assert.deepEqual(grants(w, h), [100]);
    w.close(g);
    assert.ok(w.s.mergeGuestToAccount(gid, h, start + 1).ok !== false);
    a.frame({ t: 'econ_hello' });
    assert.deepEqual(grants(w, h), [100]);
    assert.equal(allGrants(w), 1);
  } finally { w.end(); }
});
