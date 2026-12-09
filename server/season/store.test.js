// server/season/store.js: the schema refusal, each state change, and every lifetime of the spec's section 7 at open,
// on the sweep and on read. Also the start-up purge (purge.js) and the ECON seam (seasonGift in server/econ/store.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { GIFT_MAX_WB, SEASON_OPEN_END_MS, SEASON_PURGE_MS } from '../../shared/season.js';
import { MAX_SILVER } from '../../shared/econ.js';
import { SEASON_SCHEMA_ID, SeasonSchemaError, openSeasonStore } from './store.js';
import { purgeSeasonFile } from './purge.js';
import { openYearStore } from '../year/store.js';
import { LEDGER_KINDS, openEconStore } from '../econ/store.js';

const T0 = Date.UTC(2026, 11, 20, 20, 0, 0); // 2026-12-20 12:00 Reno
const DAY = 86_400_000;
const mem = () => openSeasonStore({ file: ':memory:' });
function tmp(t) { const d = mkdtempSync(path.join(tmpdir(), 'season-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d; }

test('a new file gets the schema and its marker; opening it again keeps the rows', (t) => {
  const file = path.join(tmp(t), 'season.sqlite');
  const a = openSeasonStore({ file });
  assert.equal(a.drop('p1', 3, T0), true);
  a.close();
  const b = openSeasonStore({ file });
  assert.equal(b.count(), 1);
  assert.deepEqual(b.stateOf('p1', T0).box, { point: 3, at: T0 });
  b.close();
  const db = new DatabaseSync(file);
  assert.equal(db.prepare("SELECT v FROM season_meta WHERE k = 'schema_id'").get().v, SEASON_SCHEMA_ID);
  db.close();
});

test('a file with anything else in it is refused and left byte for byte', (t) => {
  const dir = tmp(t);
  const cases = {
    'other-table': (db) => db.exec('CREATE TABLE x (a)'),
    'extra-column': (db) => { db.exec("CREATE TABLE season_meta (k TEXT PRIMARY KEY, v TEXT) WITHOUT ROWID; CREATE TABLE santa_gift (pid TEXT NOT NULL, day TEXT NOT NULL, point INTEGER NOT NULL, dropped_at INTEGER NOT NULL, caught_at INTEGER, outcome TEXT, opened_at INTEGER, extra TEXT, PRIMARY KEY (pid, day)) WITHOUT ROWID; INSERT INTO season_meta VALUES ('schema_id', 'season-santa-1')"); },
    'wrong-marker': (db, good) => { db.exec(good); db.exec("INSERT INTO season_meta VALUES ('schema_id', 'season-santa-0')"); },
    'no-marker': (db, good) => db.exec(good),
    'extra-index': (db, good) => { db.exec(good); db.exec("INSERT INTO season_meta VALUES ('schema_id', 'season-santa-1'); CREATE INDEX i ON santa_gift(day)"); },
  };
  // the good schema's own SQL, read from a store this code just made
  const ref = path.join(dir, 'ref.sqlite');
  openSeasonStore({ file: ref }).close();
  const rdb = new DatabaseSync(ref);
  const good = rdb.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((r) => r.sql).join(';\n');
  rdb.close();
  for (const [name, make] of Object.entries(cases)) {
    const file = path.join(dir, `${name}.sqlite`);
    const db = new DatabaseSync(file); make(db, good); db.close();
    const before = readFileSync(file);
    assert.throws(() => openSeasonStore({ file }), SeasonSchemaError, name);
    assert.ok(readFileSync(file).equals(before), `${name}: untouched`);
    assert.equal(existsSync(`${file}-wal`), false, `${name}: no side file`);
  }
});

test('the states: on the ground, held, opened; each change happens once', () => {
  const s = mem();
  assert.equal(s.drop('p1', 2, T0), true);
  assert.equal(s.drop('p1', 5, T0 + 1000), false, 'one row per account and day');
  assert.equal(s.drop('p1', 9, T0), false, 'not a drop point');
  assert.equal(s.drop('', 1, T0), false);
  assert.deepEqual(s.stateOf('p1', T0), { day: '2026-12-20', box: { point: 2, at: T0 }, held: 0, bells: 0, last: null });
  assert.deepEqual(s.heldList('p1', T0), []);
  assert.equal(s.fixOutcome('p1', '2026-12-20', 'bell'), null, 'not caught yet: nothing to fix');
  assert.equal(s.markOpened('p1', '2026-12-20', T0), false);
  assert.equal(s.catchBox('p1', T0 + 5000), true);
  assert.equal(s.catchBox('p1', T0 + 6000), false);
  assert.equal(s.catchBox('p2', T0), false);
  assert.deepEqual(s.stateOf('p1', T0), { day: '2026-12-20', box: null, held: 1, bells: 0, last: null });
  assert.deepEqual(s.heldList('p1', T0), [{ day: '2026-12-20', outcome: null }]);
  assert.equal(s.markOpened('p1', '2026-12-20', T0), false, 'no contents yet');
  assert.equal(s.fixOutcome('p1', '2026-12-20', 'nope'), null);
  assert.equal(s.fixOutcome('p1', '2026-12-20', 'wb15'), 'wb15');
  assert.equal(s.fixOutcome('p1', '2026-12-20', 'bell'), 'wb15', 'never drawn again');
  assert.equal(s.markOpened('p1', '2026-12-20', T0 + 9000), true);
  assert.equal(s.markOpened('p1', '2026-12-20', T0 + 9500), false);
  assert.equal(s.fixOutcome('p1', '2026-12-20', 'bell'), null, 'opened: not a held gift');
  assert.deepEqual(s.stateOf('p1', T0), { day: '2026-12-20', box: null, held: 0, bells: 0, last: { day: '2026-12-20', id: 'wb15' } });
  // the next day: a bell
  assert.equal(s.drop('p1', 1, T0 + DAY), true);
  assert.equal(s.catchBox('p1', T0 + DAY), true);
  assert.equal(s.fixOutcome('p1', '2026-12-21', 'bell'), 'bell');
  assert.equal(s.markOpened('p1', '2026-12-21', T0 + DAY + 1), true);
  assert.deepEqual(s.stateOf('p1', T0 + DAY), { day: '2026-12-21', box: null, held: 0, bells: 1, last: { day: '2026-12-21', id: 'bell' } });
  assert.equal(s.bells('p2', T0), 0);
});

test('the table itself refuses an opened row without a catch or without contents', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'season-'));
  try {
    const file = path.join(dir, 's.sqlite');
    openSeasonStore({ file }).close();
    const db = new DatabaseSync(file);
    assert.throws(() => db.exec("INSERT INTO santa_gift (pid, day, point, dropped_at, opened_at) VALUES ('p', '2026-12-20', 1, 1, 2)"));
    assert.throws(() => db.exec("INSERT INTO santa_gift (pid, day, point, dropped_at, caught_at, opened_at) VALUES ('p', '2026-12-20', 1, 1, 2, 3)"));
    db.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('lifetimes on read: a box of another day, a held gift after the opening week, anything after the purge', () => {
  const s = mem();
  s.drop('p1', 1, T0);                        // stays on the ground
  s.drop('p2', 1, T0); s.catchBox('p2', T0);  // held
  s.drop('p3', 1, T0); s.catchBox('p3', T0); s.fixOutcome('p3', '2026-12-20', 'bell'); s.markOpened('p3', '2026-12-20', T0); // opened
  assert.equal(s.today('p1', T0 + DAY), null);
  assert.equal(s.stateOf('p1', T0 + DAY).box, null);
  assert.equal(s.catchBox('p1', T0 + DAY), false, "yesterday's box cannot be caught today");
  assert.equal(s.held('p2', SEASON_OPEN_END_MS - 1), 1);
  assert.equal(s.held('p2', SEASON_OPEN_END_MS), 0);
  assert.deepEqual(s.heldList('p2', SEASON_OPEN_END_MS), []);
  assert.equal(s.bells('p3', SEASON_PURGE_MS - 1), 1);
  assert.equal(s.bells('p3', SEASON_PURGE_MS), 0);
  assert.deepEqual(s.stateOf('p3', SEASON_PURGE_MS), { day: '2027-02-07', box: null, held: 0, bells: 0, last: null });
  assert.equal(s.drop('p9', 1, SEASON_PURGE_MS), false, 'nothing is written after the purge time');
  assert.equal(s.held('p2', NaN), 0, 'an unreadable time reads nothing');
  assert.equal(s.count(), 3, 'reads delete nothing; the sweep does');
});

test('the sweep: each lifetime, in order, and the rows of accounts that are gone', () => {
  const s = mem();
  const live = () => true;
  s.drop('p1', 1, T0);
  s.drop('p2', 1, T0); s.catchBox('p2', T0);
  s.drop('p3', 1, T0); s.catchBox('p3', T0); s.fixOutcome('p3', '2026-12-20', 'bell'); s.markOpened('p3', '2026-12-20', T0);
  assert.deepEqual(s.sweep(T0, { accountLive: live }), { ground: 0, held: 0, all: 0, accounts: 0, accountsError: null });
  assert.deepEqual(s.sweep(T0 + DAY, { accountLive: live }), { ground: 1, held: 0, all: 0, accounts: 0, accountsError: null });
  assert.equal(s.sweep(SEASON_OPEN_END_MS - 1, { accountLive: live }).held, 0);
  assert.equal(s.sweep(SEASON_OPEN_END_MS, { accountLive: live }).held, 1);
  assert.equal(s.count(), 1);
  assert.equal(s.sweep(SEASON_PURGE_MS - 1, { accountLive: live }).all, 0);
  assert.equal(s.sweep(SEASON_PURGE_MS, { accountLive: () => { throw new Error('not asked after the purge'); } }).all, 1);
  assert.equal(s.count(), 0);
  // accounts
  s.drop('gone', 1, T0); s.drop('here', 1, T0);
  assert.deepEqual(s.sweep(T0), { ground: 0, held: 0, all: 0, accounts: 0, accountsError: 'no account store' });
  assert.equal(s.sweep(T0, { accountLive: () => { throw new Error('down'); } }).accountsError, 'down');
  let n = 0;
  assert.equal(s.sweep(T0, { accountLive: (pid) => { if (++n === 2) throw new Error('half'); return pid === 'here'; } }).accounts, 0, 'one answer missing: nothing deleted');
  assert.equal(s.count(), 2);
  assert.equal(s.sweep(T0, { accountLive: (pid) => (pid === 'here' ? true : undefined) }).accounts, 0, 'only a clear "no" deletes');
  assert.equal(s.sweep(T0, { accountLive: (pid) => pid === 'here' }).accounts, 1);
  assert.equal(s.today('gone', T0), null);
  assert.ok(s.today('here', T0));
  assert.deepEqual(s.sweep(NaN, { accountLive: () => false }), { ground: 0, held: 0, all: 0, accounts: 0, accountsError: null }, 'an unreadable clock deletes nothing');
  assert.equal(s.count(), 1);
});

test('close sweeps once more; a closed store reads nothing and writes nothing', () => {
  let t = T0;
  const s = openSeasonStore({ file: ':memory:', now: () => t });
  s.drop('p1', 1, T0);
  t = T0 + DAY;
  s.close({ accountLive: () => true });
  assert.equal(s.isOpen, false);
  assert.equal(s.count(), 0);
  assert.equal(s.drop('p1', 1, T0), false);
  assert.equal(s.catchBox('p1', T0), false);
  assert.deepEqual(s.heldList('p1', T0), []);
  assert.equal(s.fixOutcome('p1', '2026-12-20', 'bell'), null);
  assert.deepEqual(s.stateOf('p1', T0), { day: '2026-12-20', box: null, held: 0, bells: 0, last: null });
  s.close();
});

test('the start-up purge removes the file and its side files from the purge time on, and nothing before', (t) => {
  const dir = tmp(t);
  const env = { DATA_DIR: dir };
  const base = path.join(dir, 'season.sqlite');
  for (const f of [base, `${base}-wal`, `${base}-shm`]) writeFileSync(f, 'x');
  writeFileSync(path.join(dir, 'year.sqlite'), 'keep');
  assert.equal(purgeSeasonFile(env, SEASON_PURGE_MS - 1), 0);
  assert.equal(purgeSeasonFile(env, NaN), 0);
  assert.ok(existsSync(base));
  assert.equal(purgeSeasonFile(env, SEASON_PURGE_MS), 3);
  assert.equal(existsSync(base), false);
  assert.equal(existsSync(`${base}-wal`), false);
  assert.ok(existsSync(path.join(dir, 'year.sqlite')), 'nothing else is touched');
  assert.equal(purgeSeasonFile(env, SEASON_PURGE_MS + DAY), 0);
});

// ---- the ECON seam: server/econ/store.js seasonGift ----
function econ() {
  let clock = T0;
  const year = openYearStore({ file: ':memory:', now: () => clock });
  const store = openEconStore({ yearStore: year, now: () => clock });
  const acct = (pid) => Number(year.account(pid).id);
  return { year, store, acct, advance(ms) { clock += ms; } };
}

test('ECON: a Christmas Gift pays once per holder and note, at most 25, and the ledger adds up', () => {
  const e = econ();
  const a = e.acct('acct-a'), b = e.acct('acct-b');
  assert.ok(LEDGER_KINDS.includes('season_gift'));
  const before = e.store.stateOf(a).silver;
  const first = e.store.seasonGift(a, 15, 'santa 2026-12-20');
  assert.deepEqual({ ok: first.ok, granted: first.granted, silver: first.silver }, { ok: true, granted: true, silver: 15 });
  assert.equal(first.ledgerId, Number(e.year.db.prepare("SELECT MAX(id) AS id FROM econ_ledger WHERE holder = ? AND kind = 'season_gift'").get(a).id));
  assert.equal(e.store.stateOf(a).silver, before + 15);
  assert.deepEqual(e.store.seasonGift(a, 25, 'santa 2026-12-20'), { ok: true, granted: false, silver: 15 }, 'already paid: the amount on the ledger');
  assert.equal(e.store.stateOf(a).silver, before + 15);
  assert.equal(e.store.seasonGift(a, 25, 'santa 2026-12-21').granted, true, 'another day');
  assert.equal(e.store.seasonGift(b, 10, 'santa 2026-12-20').granted, true, 'another holder');
  assert.equal(e.store.stateOf(a).silver, before + 40);
  for (const bad of [0, -5, 1.5, GIFT_MAX_WB + 1, '10', NaN]) assert.equal(e.store.seasonGift(a, bad, 'santa 2026-12-22').ok, false, `silver ${bad}`);
  for (const bad of ['', null, 'x'.repeat(33)]) assert.equal(e.store.seasonGift(a, 10, bad).ok, false, `note ${bad}`);
  assert.equal(e.store.seasonGift(999999, 10, 'santa 2026-12-20').ok, false, 'no such holder');
  const rows = e.year.db.prepare("SELECT holder, silver_delta, note, item_kind, qty_delta FROM econ_ledger WHERE kind = 'season_gift' ORDER BY id").all().map((r) => ({ ...r }));
  assert.deepEqual(rows, [
    { holder: a, silver_delta: 15, note: 'santa 2026-12-20', item_kind: null, qty_delta: 0 },
    { holder: a, silver_delta: 25, note: 'santa 2026-12-21', item_kind: null, qty_delta: 0 },
    { holder: b, silver_delta: 10, note: 'santa 2026-12-20', item_kind: null, qty_delta: 0 },
  ]);
  assert.deepEqual(e.store.checkInvariants(), []);
});

test('ECON: a full wallet takes what fits, and the gift still counts as paid once', () => {
  const e = econ();
  const a = e.acct('acct-a');
  e.store.ensureWallet(a);
  const have = e.store.stateOf(a).silver;
  e.year.db.prepare("INSERT INTO econ_ledger (holder, at, kind, silver_delta, note) VALUES (?, ?, 'admin', ?, 'fixture')").run(a, T0, MAX_SILVER - 10 - have);
  e.year.db.prepare('UPDATE econ_wallet SET silver = ? WHERE holder = ?').run(MAX_SILVER - 10, a);
  assert.deepEqual(e.store.checkInvariants(), []);
  const r = e.store.seasonGift(a, 25, 'santa 2026-12-20');
  assert.equal(r.granted, true);
  assert.equal(r.silver, 10);
  assert.equal(e.store.stateOf(a).silver, MAX_SILVER);
  assert.deepEqual(e.store.seasonGift(a, 25, 'santa 2026-12-20'), { ok: true, granted: false, silver: 10 });
  assert.deepEqual(e.store.checkInvariants(), []);
});

test('ECON: the store function pays any live holder; only signed-in accounts are let through to it (server/econ/index.js seasonGift)', () => {
  const e = econ();
  const g = Number(e.year.createGuest('tok-1').id);
  assert.equal(e.store.seasonGift(g, 10, 'santa 2026-12-20').ok, true);
  assert.deepEqual(e.store.checkInvariants(), []);
});
