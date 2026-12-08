// fix/quest-save-signout: on a shared browser the next person never sees or uses the previous person's quest-line
// progress; a visitor keeps their own; an account gets its own progress back when it signs in here again, and its
// server deeds otherwise. Each person's keys stay in their own slot: a change of hands only writes the owner record, so
// no storage failure can lose anyone's progress.
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  OWNER_KEY, PERSON_KEYS, GUEST, ownerTag, readOwner, readRecord, settleOwnerAtStart, handOver, watchOwner, watchOtherPages,
  keptOwners, slotKey, personWritesStopped, personKeysHidden, _resetPage, ownerFitsAccount, personEvent, stopPersonWrites,
} from './owner.js';
import { hasStoredSession, _sessionStore } from '../net/link.js';
import { loadState, saveState } from '../mmo/quests.js';
import { mergeServerQuestsDone } from '../mmo/guide/nevadafit.js';

afterEach(() => _resetPage()); // every test is a fresh page

// a storage as the browsers have it: a full one refuses a write that needs more room (a same-size write fits), takes
// removals; refuseWrite / refuseRemove make the other kinds the reviewers asked about
function memStore(init = {}, { quota = Infinity, refuseWrite = () => false, refuseRemove = () => false } = {}) {
  const m = new Map(Object.entries(init));
  const size = () => [...m].reduce((n, [k, v]) => n + k.length + v.length, 0);
  const st = {
    quota,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem(k, v) {
      v = String(v);
      if (refuseWrite(k)) throw new Error('QuotaExceededError');
      const old = m.has(k) ? k.length + m.get(k).length : 0;
      if (size() - old + k.length + v.length > st.quota) throw new Error('QuotaExceededError');
      m.set(k, v);
    },
    removeItem(k) { if (refuseRemove(k)) throw new Error('SecurityError'); m.delete(k); },
    get length() { return m.size; },
    key: (i) => [...m.keys()][i] ?? null,
    names: () => [...m.keys()],
    has: (k) => m.has(k),
    raw: m,
    fill() { st.quota = size(); }, // full from now on: no write that needs more room
  };
  return st;
}
const URL_WS = 'wss://campus.example/ws';
const SESSION_KEY = 'unr-sim.session@wss://campus.example';
const withSession = (st, token = 'tok-A') => { st.raw.set(SESSION_KEY, JSON.stringify({ o: 'wss://campus.example', t: token })); return st; };
const dropSession = (st) => st.raw.delete(SESSION_KEY);
const A = ownerTag('pid-A'), B = ownerTag('pid-B');
// a record as owner.js writes it (the padding does not matter to a reader)
const mark = (st, o, m, g = 0) => st.raw.set(OWNER_KEY, JSON.stringify({ o, g, m }));

// what a student leaves behind in a slot: quests done, a collect half picked, a turn-in waiting, experience, First Year
const PERSON = (who) => [
  JSON.stringify({ seen: ['nevadafit', 'keck', 'collect-pebbles'], accepted: ['collect-pebbles'], done: ['nevadafit', 'keck'], counts: { pebble: 2 }, ready: ['first-building'], who }),
  JSON.stringify({ xp: 640, who }),
  JSON.stringify({ quest: { 'quest:keck': 1 }, who }),
  JSON.stringify({ hall: 'Argenta Hall', ticks: 2, who }),
  JSON.stringify({ month: 2, ticks: 3, doneDate: '2026-12-01', who }),
  JSON.stringify({ month: 3, ticks: 1, who }),
];
const seedSlot = (st, slot, who) => PERSON(who).forEach((v, i) => st.raw.set(slotKey(slot, i), v));
const slotWho = (st, slot) => { try { return JSON.parse(st.raw.get(slotKey(slot, 1)) || 'null')?.who ?? null; } catch { return null; } };
const septemberIn = (st, slot) => { try { return JSON.parse(st.raw.get(slotKey(slot, 4)) || 'null'); } catch { return null; } };
// what the page reads (through the storage's getItem, as the game does)
const whose = (st) => { try { return JSON.parse(st.getItem('unr.progress.v1') || 'null')?.who ?? null; } catch { return null; } };
const nothingShown = (st) => PERSON_KEYS.every((k) => st.getItem(k) === null);
const OTHER = { 'unr.mmo.prefs.v1': '{"sound":true}', 'unr.settings.v1': '{"q":1}', 'unr.mmo.blocks.v1': '[]' };
const slotOf = (st, o) => readRecord(st)?.m?.[o];

function fakeNet(account = null) {
  const h = new Map();
  return {
    auth: { get account() { return account; } },
    on(ev, cb) { if (!h.has(ev)) h.set(ev, new Set()); h.get(ev).add(cb); return () => h.get(ev)?.delete(cb); },
    emit(ev, m) { for (const cb of [...(h.get(ev) || [])]) cb(m); },
  };
}
function fakeTimers() {
  const t = { pending: null, set: (fn, ms) => { t.pending = { fn, ms }; return 1; }, clear: () => { t.pending = null; }, fire: () => { const p = t.pending; t.pending = null; p?.fn(); } };
  return t;
}

// One page of the game: a settle at start, then a watch over its net (main.js does the same).
function page(st, { session, account = null, ses = memStore(), now = () => 1_000_000, sessionKept = null, onNoRoom } = {}) {
  _resetPage();
  if (session) withSession(st, session); else dropSession(st);
  const info = settleOwnerAtStart(st, { hasSession: hasStoredSession(URL_WS, st) });
  const net = fakeNet(account);
  const reloads = [];
  const timers = fakeTimers();
  watchOwner(net, { storage: st, session: ses, page: info, reload: () => reloads.push(1), setTimer: timers.set, clearTimer: timers.clear, now, sessionKept, onNoRoom });
  return { net, reloads, timers, info };
}
const signIn = (p, pid) => p.net.emit('auth', { state: 'signed_in', account: { pid } });
const signOutHere = (p) => { p.net.emit('auth', { state: 'signed_out', local: true, sent: true }); p.net.emit('auth', { state: 'signed_out' }); };
// the game playing on: it writes its save through the storage
const play = (st, who) => { saveState({ seen: ['nevadafit'], accepted: [], done: ['nevadafit'], who }, st); st.setItem('unr.progress.v1', JSON.stringify({ xp: 10, who })); };

test('ownerTag: stable per pid, different between pids, never the pid itself', () => {
  assert.equal(ownerTag('p_abc123'), ownerTag('p_abc123'));
  assert.notEqual(ownerTag('p_abc123'), ownerTag('p_abc124'));
  assert.match(ownerTag('p_abc123'), /^a:[0-9a-z]+$/);
  assert.ok(!ownerTag('p_abc123').includes('abc123'));
  assert.equal(ownerTag(''), null);
  assert.equal(ownerTag(null), null);
});

test('hasStoredSession reads the token createLink would send, for that server origin only', () => {
  const st = memStore();
  assert.equal(hasStoredSession(URL_WS, st), false);
  withSession(st);
  assert.equal(hasStoredSession(URL_WS, st), true);
  assert.equal(hasStoredSession('wss://other.example/ws', st), false);
  assert.equal(hasStoredSession(null, st), false);
});

test('a fresh browser: the guest\'s slot is the plain keys; the visitor keeps their progress across visits', () => {
  const st = memStore(OTHER);
  let p = page(st);
  assert.equal(p.info.owner, GUEST);
  assert.equal(slotOf(st, GUEST), '');
  play(st, 'visitor');
  assert.equal(slotWho(st, ''), 'visitor');
  p = page(st);
  assert.equal(whose(st), 'visitor');
  assert.deepEqual(loadState(st).done, ['nevadafit']);
  for (const [k, v] of Object.entries(OTHER)) assert.equal(st.getItem(k), v);
});

test('sign-in over the guest\'s progress: the account takes it (as the server merges) with no restart; the guest gets a new, empty slot', () => {
  const st = memStore();
  page(st);
  play(st, 'visitor-then-A');
  const p = page(st, { session: 'tok-A' });
  assert.equal(whose(st), 'visitor-then-A', 'the guest\'s own page until the server answers');
  assert.equal(ownerFitsAccount({ pid: 'pid-A' }), false, 'no deeds of A go into the keys before the answer');
  signIn(p, 'pid-A');
  assert.equal(p.reloads.length, 0, 'the same progress, now A\'s: the page goes on');
  assert.equal(readOwner(st).owner, A);
  assert.equal(slotOf(st, A), '');
  assert.notEqual(slotOf(st, GUEST), '');
  assert.equal(ownerFitsAccount({ pid: 'pid-A' }), true);
  play(st, 'A');
  assert.equal(slotWho(st, ''), 'A');
});

test('A signs out and signs in again: every step of A\'s First Year comes back; a visitor between keeps theirs and never sees A\'s', () => {
  const st = memStore();
  let p = page(st, { session: 'tok-A', account: { pid: 'pid-A' } });
  assert.equal(readOwner(st).owner, A);
  PERSON('A').forEach((v, i) => st.setItem(PERSON_KEYS[i], v)); // A plays: August step 2, September done, October step 1
  signOutHere(p);
  assert.equal(p.reloads.length, 1);
  assert.equal(readOwner(st).owner, GUEST);
  p = page(st);
  assert.ok(nothingShown(st), 'the visitor sees nothing of A\'s');
  assert.deepEqual(loadState(st), { seen: [], accepted: [], done: [] });
  play(st, 'visitor');
  assert.equal(slotWho(st, slotOf(st, A)), 'A', 'A\'s slot untouched');
  p = page(st, { session: 'tok-A2' });
  assert.equal(whose(st), 'visitor');
  signIn(p, 'pid-A');
  assert.equal(p.reloads.length, 1, 'A\'s own slot: the page starts again');
  p = page(st, { session: 'tok-A2', account: { pid: 'pid-A' } });
  assert.equal(p.reloads.length, 0);
  assert.equal(whose(st), 'A');
  assert.deepEqual(JSON.parse(st.getItem('unr.year.september.v1')), { month: 2, ticks: 3, doneDate: '2026-12-01', who: 'A' });
  assert.deepEqual(JSON.parse(st.getItem('unr.year.october.v1')).ticks, 1);
  signOutHere(p);
  page(st);
  assert.equal(whose(st), 'visitor', 'the visitor\'s own progress is back for the visitor');
  assert.deepEqual(keptOwners({ record: readRecord(st), names: st.names() }), [A]);
});

test('page start without a session over an account\'s record (it signed out, or its session ended): the guest\'s page; nothing moves; other settings stay', () => {
  const st = memStore(OTHER);
  seedSlot(st, '', 'A');
  mark(st, A, { [A]: '', [GUEST]: '0' }, 4);
  const info = settleOwnerAtStart(st, { hasSession: false });
  assert.equal(info.owner, GUEST);
  assert.equal(info.gen, 5);
  assert.ok(nothingShown(st));
  assert.equal(slotWho(st, ''), 'A', 'A\'s progress stays where it is');
  for (const [k, v] of Object.entries(OTHER)) assert.equal(st.getItem(k), v);
});

test('watchOwner: a sign-out made here stops the page\'s writes at once, waits for the server, then starts the page again once', () => {
  const st = memStore();
  const p = page(st, { session: 'tok-A', account: { pid: 'pid-A' } });
  play(st, 'A');
  p.net.emit('auth', { state: 'signed_out', local: true, sent: true });
  assert.equal(p.reloads.length, 0);
  assert.equal(p.timers.pending.ms, 4500);
  assert.equal(personWritesStopped(), true);
  play(st, 'A-late'); // the page still runs A's quest line in memory: whatever it writes now goes nowhere
  assert.equal(slotWho(st, slotOf(st, A)), 'A');
  p.net.emit('auth', { state: 'signed_out' }); // the server's answer
  assert.equal(p.reloads.length, 1);
  assert.equal(p.timers.pending, null);
  p.net.emit('auth', { state: 'signed_out' });
  signIn(p, 'pid-B');
  assert.equal(p.reloads.length, 1);
});

test('watchOwner: no answer from the server still starts the page again; offline sign-out at once', () => {
  const st = memStore();
  let p = page(st, { session: 'tok-A', account: { pid: 'pid-A' } });
  p.net.emit('auth', { state: 'signed_out', local: true, sent: true });
  p.timers.fire();
  assert.equal(p.reloads.length, 1);
  p = page(st, { session: 'tok-A', account: { pid: 'pid-A' } });
  p.net.emit('auth', { state: 'signed_out', local: true, sent: false });
  assert.equal(p.reloads.length, 1);
});

test('a refused session and a different account restart the page; a guest signing out does not', () => {
  const st = memStore();
  let p = page(st, { session: 'tok-A', account: { pid: 'pid-A' } });
  play(st, 'A');
  p.net.emit('err', { code: 'name' });
  assert.equal(p.reloads.length, 0);
  p.net.emit('err', { code: 'auth' });
  assert.equal(p.reloads.length, 1);
  assert.equal(readOwner(st).owner, GUEST);

  p = page(st, { session: 'tok-A', account: { pid: 'pid-A' } });
  assert.equal(whose(st), 'A');
  signIn(p, 'pid-B');
  assert.equal(p.reloads.length, 1);
  p = page(st, { session: 'tok-B', account: { pid: 'pid-B' } });
  assert.ok(nothingShown(st), 'B starts with nothing of A\'s');
  assert.equal(slotWho(st, slotOf(st, A)), 'A');

  const v = memStore();
  p = page(v);
  play(v, 'visitor');
  signOutHere(p);
  assert.equal(p.reloads.length, 0);
  assert.equal(whose(v), 'visitor');
});

test('an account already signed in when the watch begins is checked at once', () => {
  const st = memStore();
  page(st, { session: 'tok-A', account: { pid: 'pid-A' } });
  const p = page(st, { session: 'tok-B', account: { pid: 'pid-B' } });
  assert.equal(p.reloads.length, 1);
  assert.equal(readOwner(st).owner, B);
});

test('a release-64 save (no record): with no session it is never shown again and emptied; with a session it is that account\'s once the server says so', () => {
  const v = memStore(OTHER);
  PERSON('A').forEach((val, i) => v.raw.set(PERSON_KEYS[i], val));
  const info = settleOwnerAtStart(v, { hasSession: false });
  assert.equal(info.owner, GUEST);
  assert.ok(nothingShown(v));
  assert.ok(PERSON_KEYS.every((k) => !v.has(k)), 'emptied');
  for (const [k, val] of Object.entries(OTHER)) assert.equal(v.getItem(k), val);
  // a visitor's own quests come back from its guest record on the server
  const q = loadState(v);
  assert.equal(mergeServerQuestsDone(q, ['q:nevadafit', 'q:keck']), true);
  assert.deepEqual(q.done.sort(), ['keck', 'nevadafit']);

  const a = memStore();
  PERSON('A').forEach((val, i) => a.raw.set(PERSON_KEYS[i], val));
  let p = page(a, { session: 'tok-A' });
  assert.equal(p.info.owner, null);
  assert.equal(whose(a), 'A', 'shown as release 64 did, until the server answers');
  signIn(p, 'pid-A');
  assert.equal(p.reloads.length, 0);
  assert.equal(readOwner(a).owner, A);
  assert.equal(slotOf(a, A), '');

  const r = memStore();
  PERSON('A').forEach((val, i) => r.raw.set(PERSON_KEYS[i], val));
  p = page(r, { session: 'tok-ended' });
  dropSession(r); // link.js drops the refused token, then says signed_out
  p.net.emit('auth', { state: 'signed_out' });
  assert.equal(p.reloads.length, 1);
  assert.ok(PERSON_KEYS.every((k) => !r.has(k)), 'whose it was cannot be told: it is not kept for anyone');
  p = page(r, { session: 'tok-B' });
  signIn(p, 'pid-B');
  page(r, { session: 'tok-B', account: { pid: 'pid-B' } });
  assert.ok(nothingShown(r), 'B never gets it');

  const off = memStore();
  PERSON('A').forEach((val, i) => off.raw.set(PERSON_KEYS[i], val));
  assert.deepEqual(settleOwnerAtStart(off, { hasSession: null }), { owner: null, gen: 0, known: false });
  assert.equal(whose(off), 'A', 'a build without a server touches nothing');
});

test('a release-64 save whose keys the storage will not remove: never shown to the visitor (it gets a slot of its own)', () => {
  const st = memStore({}, { refuseRemove: (k) => PERSON_KEYS.includes(k) });
  PERSON('A').forEach((v, i) => st.raw.set(PERSON_KEYS[i], v));
  const info = settleOwnerAtStart(st, { hasSession: false });
  assert.equal(info.owner, GUEST);
  assert.notEqual(slotOf(st, GUEST), '');
  assert.ok(nothingShown(st));
  play(st, 'visitor');
  assert.equal(slotWho(st, ''), 'A', 'the old save is left as it is, unread');
  assert.equal(whose(st), 'visitor');
});

test('five students taking turns on one browser each get their own progress back, and never another\'s', () => {
  const st = memStore();
  const pids = ['p1', 'p2', 'p3', 'p4', 'p5'];
  for (const pid of pids) {
    let p = page(st, { session: 'tok-' + pid });
    signIn(p, pid);
    p = page(st, { session: 'tok-' + pid, account: { pid } });
    if (!whose(st)) play(st, pid);
    assert.equal(whose(st), pid);
    signOutHere(p);
  }
  for (const pid of [...pids].reverse()) {
    let p = page(st, { session: 'tok2-' + pid });
    signIn(p, pid);
    p = page(st, { session: 'tok2-' + pid, account: { pid } });
    assert.equal(whose(st), pid);
    signOutHere(p);
  }
});

test('another open page that still runs A\'s quest line stops writing once this page hands the keys over, even before the storage event', () => {
  const st = memStore();
  page(st, { session: 'tok-A', account: { pid: 'pid-A' } });
  play(st, 'A');
  // page 1 (A's) stays open with A in memory; page 2 signs out
  const p1Ref = readOwner(st);
  const events = [];
  watchOtherPages({ owner: p1Ref.owner, gen: p1Ref.gen }, { storage: st, listen: (fn) => { events.push(fn); return () => {}; } });
  // page 2 (its own module state is the same here: what matters is the record it writes)
  const rec = handOver(st, GUEST);
  assert.equal(rec.o, GUEST);
  // page 1's pagehide flush lands before its storage event: it goes nowhere
  play(st, 'A-late');
  assert.equal(slotWho(st, slotOf(st, A)), 'A');
  assert.equal(slotWho(st, slotOf(st, GUEST)), null);
  events[0]({ key: OWNER_KEY, storageArea: st });
  assert.equal(personWritesStopped(), true);
});

test('full storage: a sign-out and a sign-in back to an account with a slot fit (the record keeps its length); nothing is lost', () => {
  const st = memStore();
  let p = page(st, { session: 'tok-A', account: { pid: 'pid-A' } });
  PERSON('A').forEach((v, i) => st.setItem(PERSON_KEYS[i], v));
  signOutHere(p);
  p = page(st);
  play(st, 'visitor');
  withSession(st, 'tok-A2');
  st.fill();
  p = page(st, { session: 'tok-A2' });
  signIn(p, 'pid-A');
  assert.equal(readOwner(st).owner, A, 'the record fits in a full storage');
  p = page(st, { session: 'tok-A2', account: { pid: 'pid-A' } });
  assert.equal(whose(st), 'A');
  signOutHere(p);
  assert.equal(readOwner(st).owner, GUEST);
  page(st);
  assert.equal(whose(st), 'visitor');
  assert.equal(septemberIn(st, slotOf(st, A)).ticks, 3);
});

test('full storage, a new account signing in over the guest\'s progress: the record waits for room, no person key is written meanwhile, nothing is lost', () => {
  const st = memStore();
  page(st);
  play(st, 'visitor');
  st.fill(); // the map has no room for a new account
  let p = page(st, { session: 'tok-A' });
  signIn(p, 'pid-A');
  assert.equal(p.reloads.length, 0);
  assert.equal(readOwner(st).owner, GUEST, 'not written yet');
  assert.equal(ownerFitsAccount({ pid: 'pid-A' }), true, 'the page is A\'s (its record is owed)');
  play(st, 'A'); // a write waits for the record: none while it cannot be written
  assert.equal(slotWho(st, ''), 'visitor');
  // the session could not persist either: the next visit is a visitor's, with the visitor's progress, none of A's
  p = page(st);
  assert.equal(whose(st), 'visitor');
  // room again: A signs in, takes the guest's progress, and writes
  st.quota = Infinity;
  p = page(st, { session: 'tok-A' });
  signIn(p, 'pid-A');
  assert.equal(readOwner(st).owner, A);
  play(st, 'A');
  assert.equal(whose(st), 'A');
});

test('a storage that takes removals and refuses writes (full) never loses September at a sign-in, a sign-out or the next visit', () => {
  let refusing = false;
  const st = memStore({}, { refuseWrite: () => refusing });
  let p = page(st, { session: 'tok-A', account: { pid: 'pid-A' } });
  PERSON('A').forEach((v, i) => st.setItem(PERSON_KEYS[i], v));
  signOutHere(p);
  p = page(st);
  play(st, 'visitor');
  refusing = true;
  p = page(st, { session: 'tok-A2' });
  signIn(p, 'pid-A'); // the record cannot be written: nothing moves, the page shows nothing
  assert.equal(personKeysHidden(), true);
  p = page(st); // the next visit
  signOutHere(p);
  p = page(st, { session: 'tok-A3' });
  page(st);
  assert.equal(septemberIn(st, slotOf(st, A)).ticks, 3, 'A\'s September is where it was');
  assert.equal(slotWho(st, slotOf(st, GUEST)), 'visitor');
  refusing = false;
  p = page(st, { session: 'tok-A4' });
  signIn(p, 'pid-A');
  p = page(st, { session: 'tok-A4', account: { pid: 'pid-A' } });
  assert.equal(JSON.parse(st.getItem('unr.year.september.v1')).ticks, 3);
});

test('read-only storage (no write, no removal): the page shows no account\'s keys, with or without a session, and never loops', () => {
  let ro = false;
  const st = memStore({}, { refuseWrite: () => ro, refuseRemove: () => ro });
  page(st, { session: 'tok-A', account: { pid: 'pid-A' } });
  play(st, 'A');
  ro = true;
  // a sign-out here could not take effect: the session and the record are A's still; the next page shows none of it
  const ses = memStore();
  let p = page(st, { session: 'tok-A', ses });
  assert.equal(personKeysHidden(), true);
  assert.ok(nothingShown(st));
  // without a session the record cannot become the guest's: nothing shown either
  _resetPage();
  st.raw.delete(SESSION_KEY);
  const info = settleOwnerAtStart(st, { hasSession: false });
  assert.equal(info.owner, A);
  assert.equal(personKeysHidden(), true);
  assert.ok(nothingShown(st));
  // a refused session asks for a restart once a minute at most
  p = page(st, { session: 'tok-A', ses });
  p.net.emit('err', { code: 'auth' });
  assert.ok(p.reloads.length <= 1);
  p = page(st, { session: 'tok-A', ses });
  p.net.emit('err', { code: 'auth' });
  assert.equal(p.reloads.length, 0, 'no second reload within the minute');
  assert.equal(slotWho(st, slotOf(st, A)), 'A');
});

test('a page that showed nothing while the storage refused writes starts again when it takes them and the record\'s own account signs in', () => {
  let ro = true;
  const st = memStore({}, { refuseWrite: () => ro, refuseRemove: () => false });
  seedSlot(st, '', 'A');
  st.raw.set(OWNER_KEY, JSON.stringify({ o: A, g: 0, m: { [A]: '', [GUEST]: '0' } }));
  const p = page(st);
  assert.equal(personKeysHidden(), true, 'the record could not become the guest\'s');
  ro = false; // room again
  signIn(p, 'pid-A');
  assert.equal(p.reloads.length, 1, 'it starts again to show A\'s progress');
  page(st, { session: 'tok-A', account: { pid: 'pid-A' } });
  play(st, 'A2');
  assert.equal(whose(st), 'A2', 'and saves again');
});

test('full storage: a returning student\'s session is kept in the tab, so the restart after the sign-in stays signed in', () => {
  const st = memStore();
  const tab = memStore();
  st.fill();
  const store = _sessionStore(URL_WS, st, tab);
  store.set('tok-A'); // the server's token after the sign-in: no room for it in the storage
  assert.equal(st.has(SESSION_KEY), false);
  assert.equal(store.get(), 'tok-A');
  assert.equal(hasStoredSession(URL_WS, st, tab), true, 'the tab\'s copy counts as the stored session at the restart');
  // room again: the next token goes to the storage and the tab's copy goes
  st.quota = Infinity;
  store.set('tok-A2');
  assert.equal(tab.has(SESSION_KEY), false);
  assert.equal(store.get(), 'tok-A2');
  // a sign-out removes both
  st.fill();
  store.set('tok-A3');
  store.del();
  assert.equal(hasStoredSession(URL_WS, st, tab), false);
});

test('the owner record is written at a length that does not depend on whose it is', () => {
  const st = memStore();
  page(st, { session: 'tok-A', account: { pid: 'pid-A' } });
  const len = st.raw.get(OWNER_KEY).length;
  handOver(st, GUEST);
  assert.equal(st.raw.get(OWNER_KEY).length, len);
  handOver(st, A);
  assert.equal(st.raw.get(OWNER_KEY).length, len);
});

test('returning account with no slot here (as on a new browser): the server deeds bring its quests back once the server says the page is its own', () => {
  const st = memStore();
  page(st);
  const p = page(st, { session: 'tok-A' });
  assert.equal(ownerFitsAccount({ pid: 'pid-A' }), false);
  signIn(p, 'pid-A');
  assert.equal(ownerFitsAccount({ pid: 'pid-A' }), true);
  assert.equal(ownerFitsAccount({ pid: 'pid-B' }), false);
  const q = loadState(st);
  assert.equal(mergeServerQuestsDone(q, ['q:nevadafit', 'q:keck']), true);
  saveState(q, st);
  assert.deepEqual(loadState(st).done.sort(), ['keck', 'nevadafit']);
  // a visitor page without a session takes the guest's deeds
  page(memStore());
  assert.equal(ownerFitsAccount(null), true);
});

test('storage that throws or is missing never breaks the page start or the watch', () => {
  const boom = { getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); }, removeItem() { throw new Error('x'); }, get length() { throw new Error('x'); }, key() { throw new Error('x'); } };
  assert.doesNotThrow(() => settleOwnerAtStart(boom, { hasSession: true }));
  _resetPage();
  assert.doesNotThrow(() => settleOwnerAtStart(boom, { hasSession: false }));
  assert.doesNotThrow(() => settleOwnerAtStart(null, { hasSession: true }));
  const net = fakeNet();
  assert.doesNotThrow(() => watchOwner(net, { storage: boom, session: null, mark: null, reload: () => {} }));
  assert.doesNotThrow(() => net.emit('auth', { state: 'signed_in', account: { pid: 'pid-A' } }));
  assert.doesNotThrow(() => net.emit('auth', { state: 'signed_out' }));
  assert.doesNotThrow(() => handOver(boom, GUEST));
});

test('a record that can never be written and no sessionStorage: the reload is noted in the address, once a minute', () => {
  const st = memStore({}, { refuseWrite: (k) => k === OWNER_KEY });
  seedSlot(st, '', 'A');
  st.raw.set(OWNER_KEY, JSON.stringify({ o: A, g: 0, m: { [A]: '', [GUEST]: '0' } }));
  let hash = '';
  const mark2 = { get: () => { const m = /owner-reload=(\d+)/.exec(hash); return m ? Number(m[1]) : 0; }, set: (v) => { hash = `#owner-reload=${v}`; return true; }, clear: () => { hash = ''; } };
  let t = 1_000_000;
  const run = () => {
    _resetPage();
    withSession(st, 'tok-A');
    const info = settleOwnerAtStart(st, { hasSession: true });
    const net = fakeNet();
    let reloads = 0;
    watchOwner(net, { storage: st, session: null, mark: mark2, page: info, reload: () => reloads++, now: () => t });
    net.emit('err', { code: 'auth' });
    return reloads;
  };
  assert.equal(run(), 1);
  assert.match(hash, /owner-reload=/);
  t += 1000;
  assert.equal(run(), 0);
  t += 61_000;
  assert.equal(run(), 1);
  assert.equal(slotWho(st, ''), 'A');
});

test('full storage, a new account signing in over another account\'s page: the record cannot name a slot for it, so the page shows nothing of the other\'s', () => {
  const st = memStore();
  const p0 = page(st, { session: 'tok-A', account: { pid: 'pid-A' } });
  assert.equal(p0.reloads.length, 0);
  play(st, 'A');
  withSession(st, 'tok-A');
  st.fill();
  const p = page(st, { session: 'tok-A' });
  signIn(p, 'pid-B');
  assert.equal(personKeysHidden(), true);
  assert.ok(nothingShown(st), 'B sees nothing of A\'s');
  assert.equal(readOwner(st).owner, A);
  assert.equal(slotWho(st, slotOf(st, A)), 'A');
});

test('a sign-in still owed its record, then a sign-out: the keys stay the guest\'s, nothing of the account was written', () => {
  const st = memStore();
  page(st);
  play(st, 'visitor');
  withSession(st, 'tok-A');
  st.fill();
  const p = page(st, { session: 'tok-A' });
  signIn(p, 'pid-A');
  // review round 6 (Codex): the page takes A's server deeds into its memory while the record is owed
  assert.equal(ownerFitsAccount({ pid: 'pid-A' }), true);
  play(st, 'A');
  signOutHere(p);
  // so the sign-out starts the page again on the guest's slot: nothing of A's stays in memory to be saved there later
  assert.equal(p.reloads.length, 1);
  assert.equal(personWritesStopped(), true, 'no write from the page in the meantime');
  st.quota = Infinity; // room again before the page has gone
  play(st, 'A');
  assert.equal(readOwner(st).owner, GUEST);
  assert.equal(slotWho(st, slotOf(st, GUEST)), 'visitor', 'the guest\'s slot holds nothing of A\'s');
  assert.equal(whose(st), 'A', 'the page still reads back what it wrote (in memory only) until it has gone');
  assert.equal(ownerFitsAccount({ pid: 'pid-A' }), false);
});

// review round 7 (Codex): a session that ended on the server while the browser was closed showed its account's
// progress until the server's answer. The server says when a session ends (with its clock); a session past its end
// does not count at the next start, so the page starts as the guest's and never shows the account's slot
test('a stored session past the end the server gave starts the page as the guest\'s: the account\'s slot is never shown', () => {
  const st = memStore();
  page(st);
  play(st, 'visitor');
  const TOK = 'tok-A' + 'x'.repeat(38);
  let p = page(st, { session: TOK });
  signIn(p, 'pid-A');
  p = page(st, { session: TOK, account: { pid: 'pid-A' } });
  play(st, 'A');
  const tab = memStore();
  const store = _sessionStore(URL_WS, st, tab);
  const now = Date.now();
  store.ends(TOK, now + 30 * 86400000); // the server's word at the sign-in: 30 days
  assert.equal(hasStoredSession(URL_WS, st, tab, now), true, 'a session before its end counts');
  assert.equal(hasStoredSession(URL_WS, st, tab, now + 31 * 86400000), false, 'past its end it does not');
  // the session ended while the browser was closed: the next visitor opens the page
  store.ends(TOK, now - 1000);
  _resetPage();
  const info = settleOwnerAtStart(st, { hasSession: hasStoredSession(URL_WS, st) });
  assert.equal(info.owner, GUEST);
  assert.equal(whose(st), null, 'the guest\'s own (empty: A took the visitor\'s progress at the sign-in), nothing of A\'s');
  assert.equal(slotWho(st, slotOf(st, A)), 'A', 'A\'s slot is kept for A');
  // a token stored before the server said when it ends (release 64, or no answer yet) still counts
  withSession(st, TOK);
  assert.equal(hasStoredSession(URL_WS, st), true);
  // the link keeps the server's word, moved onto this browser's clock
  const link = readFileSync(new URL('../net/link.js', import.meta.url), 'utf8');
  assert.match(link, /if \(authToken && Number\.isFinite\(m\.sessionEnds\) && Number\.isFinite\(m\.serverNow\)\) session\.ends\(authToken, m\.sessionEnds \+ \(Date\.now\(\) - m\.serverNow\)\);/);
});

// review round 7 (Codex): a release-64 save the server confirmed as the account's while its record could not be written
// (storage exactly full on every start), then a sign-out: the next start without a session dropped it as no one's
test('a release-64 save confirmed as the account\'s with its record still owed, then a sign-out: it stays the account\'s', () => {
  const st = memStore();
  PERSON('A').forEach((val, i) => st.raw.set(PERSON_KEYS[i], val));
  const TOK = 'tok-A' + 'x'.repeat(38); // a session token as the server makes them (43 characters)
  withSession(st, TOK);
  st.fill();
  let p = null;
  const ses = memStore(); // one tab (round 8, Neon): its sessionStorage lasts across the starts, so the guard holds the second restart back
  for (let start = 0; start < 2; start++) { // two starts, the server confirming A each time, the record never written
    p = page(st, { session: TOK, ses });
    signIn(p, 'pid-A');
    assert.equal(readRecord(st), null, 'no room for the record');
    assert.equal(p.reloads.length, start === 0 ? 1 : 0, start === 0 ? 'the first restart' : 'held back within the minute');
  }
  dropSession(st); // the sign-out takes the session token away first (src/net/link.js logout)
  signOutHere(p);
  assert.equal(p.reloads.length, 1, 'the page starts again as the guest\'s');
  assert.equal(slotOf(st, A), '', 'the record says the save is A\'s');
  assert.equal(readOwner(st).owner, GUEST);
  page(st); // the next start, with no session
  assert.ok(nothingShown(st) || whose(st) !== 'A', 'none of A\'s is shown to the visitor');
  assert.equal(JSON.parse(st.raw.get('unr.year.september.v1')).ticks, 3, 'September is kept');
  st.quota = Infinity;
  page(st, { session: TOK, account: { pid: 'pid-A' } });
  assert.equal(whose(st), 'A');
  assert.equal(JSON.parse(st.getItem('unr.year.september.v1')).ticks, 3, 'A finds September again');
});

// review round 7 (Codex): a page whose writes are stopped read its own year save back as missing, and the First Year
// engine took that for a chapter reset (August null at its first arrival). It reads back what it wrote, in memory only
test('a page that cannot store its person keys reads back what it wrote (in memory only); nothing reaches the storage', () => {
  const st = memStore();
  page(st);
  play(st, 'visitor');
  const before = st.raw.get('unr.year.v1') ?? null;
  stopPersonWrites(st);
  st.setItem('unr.year.v1', JSON.stringify({ month: 'august', ticks: 1 }));
  assert.equal(JSON.parse(st.getItem('unr.year.v1')).ticks, 1, 'the chapter is still there for this page');
  assert.equal(st.raw.get('unr.year.v1') ?? null, before, 'and not in the storage');
  st.removeItem('unr.year.v1');
  assert.equal(st.getItem('unr.year.v1'), null, 'a removal reads back as removed');
  assert.equal(st.raw.get('unr.year.v1') ?? null, before);
  // a pending adoption in a full storage (a tab session kept the token): the page plays on and reads its writes back
  const st2 = memStore();
  page(st2);
  play(st2, 'visitor');
  st2.fill();
  const p2 = page(st2, { session: 'tok-B', sessionKept: () => true });
  signIn(p2, 'pid-B');
  assert.equal(p2.reloads.length, 0, 'B takes the guest\'s slot: the page goes on');
  st2.setItem('unr.year.v1', JSON.stringify({ month: 'august', ticks: 0 }));
  assert.equal(JSON.parse(st2.getItem('unr.year.v1')).ticks, 0, 'August is read back, not taken for a reset');
});

// review round 8 (Neon): a sign-in stopped for want of room keeps the account's play in the page's memory. Round 7
// stored it into the guest's slot at the sign-out, or into the slot of a new account taking the guest's slot. Now it
// is never stored: the sign-out, or any later change of whose the keys are, starts the page again on what is stored
const noneOf = (st, who) => [...st.raw.values()].every((v) => !v.includes(`"who":"${who}"`));
test('a sign-in stopped for want of room: its play is never stored; the sign-out, or a new account taking the guest\'s slot, starts the page again on what is stored', () => {
  // a browser where A has a slot and the guest has played since, now exactly full
  const browser = () => {
    const st = memStore();
    page(st);
    play(st, 'visitor');
    const p = page(st, { session: 'tok-A' });
    signIn(p, 'pid-A');
    play(st, 'A');
    signOutHere(p);
    page(st);
    play(st, 'visitor2');
    st.fill();
    return st;
  };
  let st = browser();
  let p = page(st, { sessionKept: () => false, onNoRoom: () => {} });
  signIn(p, 'pid-A');
  assert.equal(personWritesStopped(), true);
  assert.equal(p.reloads.length, 0);
  play(st, 'A-here'); // A plays on this page: in memory only
  assert.equal(whose(st), 'A-here');
  signOutHere(p);
  assert.equal(p.reloads.length, 1, 'the sign-out starts the page again');
  assert.equal(whose(st), 'visitor2', 'the page reads what is stored, nothing of A\'s play');
  assert.equal(slotWho(st, slotOf(st, GUEST)), 'visitor2');
  assert.ok(noneOf(st, 'A-here'), 'A\'s play is nowhere in the storage');
  // a new account C takes the guest's slot (which alone would not restart the page), with room or without
  for (const room of [true, false]) {
    st = browser();
    const guestSlot = slotOf(st, GUEST);
    let roomy = false;
    p = page(st, { sessionKept: () => roomy, onNoRoom: () => {} });
    signIn(p, 'pid-A');
    play(st, 'A-here');
    if (room) st.quota = Infinity;
    roomy = true;
    signIn(p, 'pid-C');
    assert.equal(p.reloads.length, 1, `C signing in starts the page again (room: ${room})`);
    st.quota = Infinity;
    play(st, 'late'); // the page has not gone yet: it writes nothing
    assert.ok(noneOf(st, 'A-here') && noneOf(st, 'late'), `nothing of A's play is stored (room: ${room})`);
    assert.equal(slotWho(st, guestSlot), 'visitor2', 'the guest\'s stored progress is as it was');
    if (room) assert.equal(slotOf(st, ownerTag('pid-C')), guestSlot, 'C took it');
    else assert.equal(readOwner(st).owner, GUEST, 'no room: the record is the guest\'s still');
  }
});

// review round 8 (Neon): a record that cannot be written asks for a restart at every start; the guard lets one through
// a minute. The page it held back stayed, showing none of the keys but holding the account's quests in memory (the
// server's deeds), and ignored the sign-out and the next account's sign-in
test('a restart the reload guard held back: the sign-out, or another account signing in, starts the page again; the same account again does not', () => {
  const st = memStore({ filler: 'x'.repeat(40) });
  st.fill();
  const ses = memStore(); // one tab: its sessionStorage lasts across the restarts
  let p = page(st, { session: 'tok-A', ses });
  signIn(p, 'pid-A');
  assert.equal(p.reloads.length, 1, 'the first restart');
  p = page(st, { session: 'tok-A', ses });
  signIn(p, 'pid-A');
  assert.equal(p.reloads.length, 0, 'held back within the minute');
  assert.ok(personKeysHidden());
  assert.equal(ownerFitsAccount({ pid: 'pid-A' }), true, 'the server\'s deeds go into the page\'s memory');
  play(st, 'A');
  assert.equal(whose(st), 'A');
  signIn(p, 'pid-A'); // the same account again (a reconnect): nothing new
  assert.equal(p.reloads.length, 0);
  signOutHere(p);
  assert.equal(p.reloads.length, 1, 'the sign-out starts the page again');
  assert.equal(whose(st), null, 'nothing of A\'s is read back');
  assert.ok(noneOf(st, 'A'));
  // the restart cleared the guard: the next start restarts once more, the one after is held back
  p = page(st, { session: 'tok-A', ses });
  signIn(p, 'pid-A');
  assert.equal(p.reloads.length, 1);
  p = page(st, { session: 'tok-A', ses });
  signIn(p, 'pid-A');
  assert.equal(p.reloads.length, 0);
  play(st, 'A');
  signIn(p, 'pid-B'); // B signs in on this tab (A's session replaced)
  assert.equal(p.reloads.length, 1, 'another account signing in starts the page again');
  assert.equal(whose(st), null);
  assert.ok(noneOf(st, 'A'));
  // the server refusing the session (err auth) on a held-back page starts it again too
  p = page(st, { session: 'tok-A', ses });
  signIn(p, 'pid-A');
  p.net.emit('err', { code: 'auth' });
  assert.equal(p.reloads.length, 1);
});

// review round 8 (Neon): with a sign-in's record owed, the page reads its writes back from memory; once room came back,
// the record and the one key being written were stored, the others never (a First Year chapter lost at the next start).
// A removal went straight to the slot before the record named its owner
test('a sign-in owed its record: once there is room, everything the page wrote meanwhile is stored with the record; a removal waits for it too', () => {
  const st = memStore();
  page(st);
  play(st, 'visitor');
  st.setItem('unr.year.september.v1', JSON.stringify({ month: 2, ticks: 1 }));
  st.fill();
  const p = page(st, { session: 'tok-B', sessionKept: () => true });
  signIn(p, 'pid-B');
  assert.equal(p.reloads.length, 0, 'B takes the guest\'s slot: the page goes on');
  const slot = slotOf(st, GUEST);
  st.setItem('unr.year.v1', JSON.stringify({ month: 'august', ticks: 2 }));
  st.removeItem('unr.year.september.v1');
  assert.equal(st.getItem('unr.year.september.v1'), null, 'the removal reads back');
  assert.ok(st.raw.has(slotKey(slot, 4)), 'not removed from the slot while the record is owed');
  assert.ok(!st.raw.has(slotKey(slot, 3)) || !st.raw.get(slotKey(slot, 3)).includes('"ticks":2'), 'nor the chapter written');
  assert.equal(readOwner(st).owner, GUEST, 'still owed');
  st.quota = Infinity; // room again: the next write stores the record first, then everything written meanwhile
  st.setItem('unr.progress.v1', JSON.stringify({ xp: 20, who: 'B' }));
  assert.equal(readOwner(st).owner, ownerTag('pid-B'));
  const b = slotOf(st, ownerTag('pid-B'));
  assert.equal(JSON.parse(st.raw.get(slotKey(b, 3))).ticks, 2, 'the chapter written while owed is stored');
  assert.equal(st.raw.has(slotKey(b, 4)), false, 'the removal made while owed is done');
  assert.equal(slotWho(st, b), 'B');
});

// review round 6 (Codex): a release-64 save whose first record could not be written (storage exactly full) stays the
// legacy save the server is to name, also when room comes back before the sign-in is answered
test('a release-64 save whose first record did not fit becomes the account\'s at the sign-in once there is room, every chapter with it', () => {
  const st = memStore();
  PERSON('A').forEach((val, i) => st.raw.set(PERSON_KEYS[i], val));
  withSession(st, 'tok-A');
  st.fill();
  _resetPage();
  const info = settleOwnerAtStart(st, { hasSession: true });
  assert.equal(readRecord(st), null, 'the first record did not fit');
  assert.ok(nothingShown(st), 'shown to no one until the record is written');
  const net = fakeNet();
  const reloads = [];
  watchOwner(net, { storage: st, session: memStore(), page: info, reload: () => reloads.push(1), now: () => 1_000_000 });
  st.quota = Infinity; // room again before the server answers
  net.emit('auth', { state: 'signed_in', account: { pid: 'pid-A' } });
  assert.equal(reloads.length, 1, 'the page starts again to show it');
  assert.equal(slotOf(st, A), '', 'the account takes the legacy save, not a new, empty slot');
  page(st, { session: 'tok-A', account: { pid: 'pid-A' } });
  assert.equal(whose(st), 'A');
  assert.equal(JSON.parse(st.getItem('unr.year.september.v1')).ticks, 3, 'September is there');
  assert.equal(JSON.parse(st.getItem('unr.year.v1')).ticks, 2, 'August is there');
});

// review round 6 (Codex): localStorage full and no sessionStorage: a restart after a sign-in would come back as the
// guest's every time. The page does not switch, writes nothing more, and the player is told why
test('a sign-in whose session cannot be kept anywhere does not restart the page; it writes nothing more and says so', () => {
  const st = memStore();
  page(st);
  play(st, 'visitor');
  let p = page(st, { session: 'tok-A' });
  signIn(p, 'pid-A');
  play(st, 'A');
  signOutHere(p);
  p = page(st);
  play(st, 'visitor2');
  st.fill();
  let told = 0;
  p = page(st, { sessionKept: () => false, onNoRoom: () => { told++; } });
  signIn(p, 'pid-A');
  assert.equal(p.reloads.length, 0, 'no restart that would come back as the guest\'s');
  assert.equal(told, 1);
  assert.equal(readOwner(st).owner, GUEST);
  assert.equal(personWritesStopped(), true);
  play(st, 'A-here');
  assert.equal(slotWho(st, slotOf(st, GUEST)), 'visitor2', 'nothing of the account goes into the guest\'s slot');
  assert.equal(whose(st), 'A-here', 'the page reads back what it wrote, in memory only');
  assert.equal(slotWho(st, slotOf(st, A)), 'A', 'A\'s own slot is as it was');
  // with a session that is kept, the same sign-in starts the page again on A's slot
  p = page(st, { sessionKept: () => true, onNoRoom: () => { told++; } });
  signIn(p, 'pid-A');
  assert.equal(p.reloads.length, 1);
  assert.equal(told, 1);
  assert.equal(readOwner(st).owner, A);
});

// review round 6 (Codex follow-up): the game's storage handlers take in another tab's save from the event itself
test('a storage event is taken in only for this page\'s own slot, under the plain key name; never another person\'s', () => {
  const st = memStore();
  page(st);
  play(st, 'visitor'); // the guest has the plain keys
  let p = page(st, { session: 'tok-A' });
  signIn(p, 'pid-A'); // A takes the guest's slot ''; the guest gets a new one
  const gs = slotOf(st, GUEST);
  assert.notEqual(gs, '');
  const ev = (key, newValue = '{}') => ({ key, newValue, oldValue: null, storageArea: st });
  // A's page: its own slot is the plain keys
  assert.equal(personEvent(ev('unr.mmo.quests.v1'), st)?.key, 'unr.mmo.quests.v1');
  assert.equal(personEvent(ev(slotKey(gs, 0)), st), null, 'the guest\'s slot is not A\'s');
  assert.equal(personEvent(ev('unr.settings.v1'), st)?.key, 'unr.settings.v1', 'other keys as they are');
  // the guest's page (after A signs out): its slot's keys come in under the plain names; the plain keys (A's) never
  signOutHere(p);
  p = page(st);
  assert.equal(readOwner(st).owner, GUEST);
  const mine = personEvent(ev(slotKey(gs, 0), '{"done":["x"]}'), st);
  assert.equal(mine.key, 'unr.mmo.quests.v1');
  assert.equal(mine.newValue, '{"done":["x"]}');
  assert.equal(personEvent(ev('unr.mmo.quests.v1'), st), null, 'A\'s save, written by A\'s page in another tab, is not taken in');
  // once the keys changed hands under this page, nothing more is taken in
  handOver(st, A);
  assert.equal(personEvent(ev(slotKey(gs, 0)), st), null);
});
