// Tests for server/econ/store.js: every row of the spec 8.1 ledger table, inventory placement, idempotency,
// guest merge (6.1), forget (8.2), the append-only triggers and checkInvariants() after each step.
import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { openYearStore } from '../year/store.js';
import { ECON_SCHEMA_ID, ECON_SCHEMA_OBJECTS, ECON_SCHEMA_VERSION, EconSchemaError, MAX_TIME_MS, econSchemaStatus, MAX_WEIGHT_TOTAL, isTime, openEconStore } from './store.js';
import { adjust, report } from './admin.js';
import {
  COUNTER, COURSE_REWARD, MAX_SILVER, MERGE_SILVER_CAP, PAGE_PRICES, PASS_CAP, PENDING_SOFT_CAP, STARTER_GRANT, TASK_DWELL_MS,
  TASK_BONUS_PER_DAY, TASK_MIN_GAP_MS, TASK_REWARD, WELCOME_SILVER, rollBookChest, storeRack, wearItems,
  ITEMS, SLOTS_PER_PAGE,
} from '../../shared/econ.js';
import { renoDayKey } from '../../shared/academics.js';

const T0 = Date.UTC(2026, 11, 5, 20, 0, 0);

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const seededRng = (seed) => {
  const r = mulberry32(seed);
  return (n) => Math.floor(r() * n);
};

function setup({ seed = 1, econDelayMs = 0, starters = false } = {}) {
  let clock = T0;
  const now = () => clock;
  const year = openYearStore({ file: ':memory:', now });
  const pre = { account: year.account('pre-launch') };
  clock += econDelayMs;
  const econ = openEconStore({ yearStore: year, now, rng: seed === null ? undefined : seededRng(seed) });
  const starterMarker = (id) => {
    econ.ensureWallet(id);
    year.db.prepare("INSERT INTO econ_ledger (holder, at, kind, note) VALUES (?, ?, 'starter', 'fixture')").run(id, clock);
  };
  const ctx = {
    year,
    econ,
    db: year.db,
    pre,
    now,
    advance(ms) { clock += ms; },
    // Test holders have declared a major (enrolment needs one); pass null for an undeclared holder. With
    // `setup({ starters: true })` a declared holder also has its starter, as every declared player has (the declaration
    // pays it): a zero-delta `starter` marker, so a merge (which settles both sides first) pays no fixture
    // starter. `{ starter: false }` on one holder leaves its starter owed.
    acct(pid, major = 'math', { starter = starters } = {}) {
      const id = Number(year.account(pid).id);
      year.db.prepare('UPDATE holders SET department = ? WHERE id = ?').run(major, id);
      if (major && starter) starterMarker(id);
      return id;
    },
    guest(tok, major = 'math', { starter = starters } = {}) {
      const id = Number(year.createGuest(tok).id);
      year.db.prepare('UPDATE holders SET department = ? WHERE id = ?').run(major, id);
      if (major && starter) starterMarker(id);
      return id;
    },
    clean() { assert.deepEqual(econ.checkInvariants(), []); },
    ledger(holder) {
      return year.db.prepare('SELECT * FROM econ_ledger WHERE holder = ? ORDER BY id').all(holder)
        .map((r) => ({ ...r }));
    },
    items(holder, place) {
      return econ.stateOf(holder).items.filter((i) => !place || i.place === place);
    },
    give(holder, kind, qty, opts = {}) {
      const r = econ.grant(holder, kind, qty, { ledgerKind: 'admin', system: true, ...opts });
      assert.equal(r.ok, true, JSON.stringify(r));
      return r;
    },
    retire(guestId, accountId) {
      return year.tx(() => {
        year.db.prepare('UPDATE holders SET merged_into = ?, merged_at = ? WHERE id = ?').run(accountId, clock, guestId);
        return econ.mergeInTx(guestId, accountId, clock);
      });
    },
  };
  return ctx;
}

const pick = (r, keys) => Object.fromEntries(keys.map((k) => [k, r[k]]));
const DAY = 86400000;

/** Enrol `courses` and fill the holder's open tasks (spec D1). */
function withTasks(c, h, courses = ['math-1']) {
  for (const id of courses) assert.equal(c.econ.enrol(h, id).ok, true, id);
  c.econ.fillTasks(h, c.now());
  return c.econ.openTasks(h);
}
/** Arrive at task `seq`, wait the dwell, claim; returns the claim result. */
function claimAt(c, h, seq) {
  c.econ.markArrived(h, seq, c.now());
  c.advance(TASK_DWELL_MS);
  return c.econ.claimTask(h, seq, c.now());
}
/** Insert a YEAR course_sessions row (the session itself, after the hook). */
function addSession(c, h, courseId, dayKey) {
  c.db.prepare(`INSERT INTO course_sessions (holder, course_id, dept_id, day_key, xp, at) VALUES (?, ?, ?, ?, 0, ?)`)
    .run(h, courseId, courseId.replace(/-\d+$/, ''), dayKey, c.now());
}
const LROW = ['kind', 'item_kind', 'qty_delta', 'silver_delta', 'dept_id', 'pass_delta'];

// Grandfathering is a marker row (spec 6.6), written only by the grandfather pass in the server; tests that
// need a grandfathered course write the marker directly.
function grand(c, h, courseId) { c.db.prepare('INSERT OR IGNORE INTO econ_grandfather (holder, course_id) VALUES (?, ?)').run(h, courseId); }

test('schema: one released version (1) in econ_meta, YEAR user_version untouched, launch markers set once, reopen writes nothing', () => {
  const c = setup();
  assert.equal(ECON_SCHEMA_VERSION, 1);
  assert.equal(c.econ.schemaVersion(), 1);
  assert.equal(c.econ.meta('schema_version'), '1');
  assert.equal(c.econ.meta('schema_id'), ECON_SCHEMA_ID, 'the released marker (no pre-release build wrote it)');
  assert.deepEqual(c.db.prepare("SELECT type || ':' || name AS n FROM sqlite_master WHERE (name GLOB 'econ_*' OR tbl_name GLOB 'econ_*') AND name NOT GLOB 'sqlite_autoindex_*' ORDER BY type, name").all().map((r) => r.n),
    [...ECON_SCHEMA_OBJECTS].sort(), 'ECON_SCHEMA_OBJECTS is exactly what a fresh creation makes');
  // No ECON object sits on a YEAR table, so nothing of ECON's can fire or fail in a YEAR operation.
  assert.deepEqual(c.db.prepare("SELECT type || ':' || name AS n FROM sqlite_master WHERE name GLOB 'econ_*' AND tbl_name NOT GLOB 'econ_*'").all(), []);
  // YEAR's own version (3 since CLASS PR 2's course_sessions migration) is what a YEAR store without ECON has.
  const bare = openYearStore({ file: ':memory:', now: c.now });
  const yearVersion = Number(bare.db.prepare('PRAGMA user_version').get().user_version);
  bare.close();
  assert.ok(yearVersion >= 3);
  assert.equal(Number(c.db.prepare('PRAGMA user_version').get().user_version), yearVersion);
  assert.equal(c.econ.meta('forget_open'), '0');
  const launch = c.econ.meta('econ_launch_at');
  assert.equal(launch, String(T0));
  assert.equal(c.econ.meta('welcome_max_holder'), String(c.pre.account.id), 'the highest holder id at launch');
  for (const t of ['econ_meta', 'econ_wallet', 'econ_items', 'econ_passes', 'econ_enrol', 'econ_tasks', 'econ_listings',
    'econ_ledger', 'econ_ip', 'econ_requests', 'econ_merged', 'econ_course_baseline']) {
    assert.ok(c.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t), t);
  }
  for (const t of ['econ_ledger_no_update', 'econ_ledger_no_delete']) {
    assert.ok(c.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'trigger' AND name = ?").get(t), t);
  }
  for (const t of ['econ_ledger_buy', 'econ_requests_holder']) {
    assert.ok(c.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ?").get(t), t);
  }
  // econ_passes is bounded by the fixed PASS_SCHEMA_MAX, not by PASS_CAP (D6: a catalogue change needs no new schema).
  assert.match(c.db.prepare("SELECT sql FROM sqlite_master WHERE name = 'econ_passes'").get().sql, /n <= 100\b/);
  const snapshot = () => JSON.stringify([
    c.db.prepare('SELECT type, name, sql FROM sqlite_master ORDER BY type, name').all(),
    c.db.prepare('SELECT k, v FROM econ_meta ORDER BY k').all(),
  ]);
  const before = snapshot();
  c.advance(5000);
  const again = openEconStore({ yearStore: c.year, now: c.now });
  assert.equal(again.schemaVersion(), 1);
  assert.equal(snapshot(), before, 'reopening writes nothing (markers not moved)');
  c.clean();
});

test('schema: ECON tables that are not the released schema (no released marker, another marker, or another object set) are refused with EconSchemaError; nothing is written', () => {
  const noMarker = (db) => db.prepare("DELETE FROM econ_meta WHERE k = 'schema_id'").run();
  const cases = [
    // Pre-release builds wrote schema_version 1, 2 or 3 and never the released marker.
    ['pre-release (schema_version 1)', (db) => noMarker(db)],
    ['pre-release (schema_version 2)', (db) => { noMarker(db); db.prepare("UPDATE econ_meta SET v = '2' WHERE k = 'schema_version'").run(); }],
    ['pre-release (schema_version 3)', (db) => { noMarker(db); db.prepare("UPDATE econ_meta SET v = '3' WHERE k = 'schema_version'").run(); }],
    ['none', (db) => { noMarker(db); db.prepare("DELETE FROM econ_meta WHERE k = 'schema_version'").run(); }],
    ['none', (db) => db.exec('DROP TABLE econ_meta')],
    ['econ-released-0', (db) => db.prepare("UPDATE econ_meta SET v = 'econ-released-0' WHERE k = 'schema_id'").run()],
    // The marker with another object set.
    [`${ECON_SCHEMA_ID} with missing [table:econ_ip]`, (db) => db.exec('DROP TABLE econ_ip')],
    [`${ECON_SCHEMA_ID} with extra [table:econ_extra]`, (db) => db.exec('CREATE TABLE econ_extra (x)')],
    [`${ECON_SCHEMA_ID} with missing [trigger:econ_ledger_no_update]`, (db) => db.exec('DROP TRIGGER econ_ledger_no_update')],
    // Every object type counts, also one on a YEAR table or on an ECON table under another name.
    [`${ECON_SCHEMA_ID} with extra [view:econ_old_summary]`, (db) => db.exec('CREATE VIEW econ_old_summary AS SELECT 1 AS v')],
    [`${ECON_SCHEMA_ID} with extra [index:econ_leftover]`, (db) => db.exec('CREATE INDEX econ_leftover ON holders(created)')],
    [`${ECON_SCHEMA_ID} with extra [trigger:econ_on_year]`, (db) => db.exec('CREATE TRIGGER econ_on_year AFTER UPDATE ON holders BEGIN SELECT 1; END')],
    [`${ECON_SCHEMA_ID} with extra [index:wallet_by_silver]`, (db) => db.exec('CREATE INDEX wallet_by_silver ON econ_wallet(silver)')],
    // The same names with other SQL (a build keyed receipts per holder).
    [`${ECON_SCHEMA_ID} with changed [table:econ_requests]`, (db) => db.exec(`DROP INDEX econ_requests_holder; DROP TABLE econ_requests;
      CREATE TABLE econ_requests (holder INTEGER NOT NULL, req_id TEXT NOT NULL, at INTEGER NOT NULL, result TEXT NOT NULL, PRIMARY KEY (holder, req_id));
      CREATE INDEX econ_requests_holder ON econ_requests(holder);`)],
  ];
  for (const [found, tamper] of cases) {
    const year = openYearStore({ file: ':memory:', now: () => T0 });
    openEconStore({ yearStore: year, now: () => T0 });
    tamper(year.db);
    const snapshot = () => JSON.stringify([
      year.db.prepare('SELECT type, name, sql FROM sqlite_master ORDER BY type, name').all(),
      year.db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE name = 'econ_meta'").get()
        ? year.db.prepare('SELECT k, v FROM econ_meta ORDER BY k').all() : null,
    ]);
    const before = snapshot();
    assert.throws(() => openEconStore({ yearStore: year, now: () => T0 + 1 }), (err) => {
      assert.ok(err instanceof EconSchemaError);
      assert.equal(err.found, found);
      assert.equal(err.message, `ECON schema ${found} found, expected ${ECON_SCHEMA_ID}; ECON stays off`);
      return true;
    });
    assert.equal(snapshot(), before, `nothing written (found ${found})`);
    assert.equal(year.db.isTransaction, false);
    year.close();
  }
});

test('schema: a database a pre-release build (d5f2de72) created, with schema_version 1, is refused; nothing is written', () => {
  const year = openYearStore({ file: ':memory:', now: () => T0 });
  year.db.exec(readFileSync(new URL('./testdata/econ-d5f2de72.sql', import.meta.url), 'utf8'));
  assert.equal(year.db.prepare("SELECT v FROM econ_meta WHERE k = 'schema_version'").get().v, '1', 'the fixture says version 1');
  const snapshot = () => JSON.stringify([year.db.prepare('SELECT type, name, sql FROM sqlite_master ORDER BY type, name').all(),
    year.db.prepare('SELECT k, v FROM econ_meta ORDER BY k').all()]);
  const before = snapshot();
  assert.throws(() => openEconStore({ yearStore: year, now: () => T0 }), (err) => {
    assert.ok(err instanceof EconSchemaError);
    assert.equal(err.message, `ECON schema pre-release (schema_version 1) found, expected ${ECON_SCHEMA_ID}; ECON stays off`);
    return true;
  });
  assert.equal(snapshot(), before);
  assert.equal(year.db.isTransaction, false);
  year.close();
});

test('schema: guests YEAR merged before ECON existed are recorded as done (they hold no ECON value); later merges are pending until replayed', () => {
  let clock = T0;
  const year = openYearStore({ file: ':memory:', now: () => clock });
  const a = Number(year.account('old-account').id);
  const g0 = Number(year.createGuest('old-guest').id);
  assert.ok(year.mergeGuestToAccount(g0, a, clock).merged);
  clock += 1000;
  const econ = openEconStore({ yearStore: year, now: () => clock });
  assert.deepEqual({ ...year.db.prepare('SELECT guest, account FROM econ_merged').get() }, { guest: g0, account: a });
  // A launch-time holder owes only its welcome, paid by its first settle.
  assert.deepEqual(econ.debtOf(a), { starter: false, welcome: true, enrolled: [] }, 'nothing pending but the welcome');
  const g1 = Number(year.createGuest('new-guest').id);
  year.db.prepare('UPDATE holders SET merged_into = ?, merged_at = ? WHERE id = ?').run(a, clock, g1); // another writer
  assert.deepEqual(econ.pendingMerges(), [{ guestId: g1, accountId: a, at: clock }]);
  assert.deepEqual(econ.replayPendingMerges(), { ok: true, replayed: 1 });
  assert.equal(econ.settle(a).ok, true);
  assert.equal(econ.debtOf(a), null);
  year.close();
});

test('schema: "empty" means no ECON object of any type; a lone econ_* index, view or trigger is refused and nothing is written', () => {
  for (const [obj, sql] of [
    ['index:econ_leftover', 'CREATE INDEX econ_leftover ON holders(created)'],
    ['view:econ_old_summary', 'CREATE VIEW econ_old_summary AS SELECT 1 AS v'],
    ['trigger:econ_old', 'CREATE TRIGGER econ_old AFTER UPDATE ON holders BEGIN SELECT 1; END'],
  ]) {
    const year = openYearStore({ file: ':memory:', now: () => T0 });
    year.db.exec(sql);
    assert.deepEqual(econSchemaStatus(year.db), { state: 'refused', found: 'none' }, obj);
    const before = JSON.stringify(year.db.prepare('SELECT type, name, sql FROM sqlite_master ORDER BY type, name').all());
    assert.throws(() => openEconStore({ yearStore: year, now: () => T0 }), (err) => err instanceof EconSchemaError && err.found === 'none');
    assert.equal(JSON.stringify(year.db.prepare('SELECT type, name, sql FROM sqlite_master ORDER BY type, name').all()), before, `nothing written (${obj})`);
    year.close();
  }
});

test('InTx functions refuse to run outside a transaction', () => {
  const c = setup();
  const a = c.acct('a');
  assert.throws(() => c.econ.grantInTx(a, 'chest.book', 1, { ledgerKind: 'admin' }), /inside a transaction/);
  assert.throws(() => c.econ.usePassInTx(a, 'math'), /inside a transaction/);
  assert.throws(() => c.econ.mergeInTx(a, a, 1), /inside a transaction/);
});

test('grant: fills same stacks, then free slots, then pending; bound never shares a stack', () => {
  const c = setup();
  const a = c.acct('a');
  c.give(a, 'book.math', 30);
  c.give(a, 'book.math', 30);
  let bag = c.items(a, 'bag');
  assert.deepEqual(bag.map((i) => [i.kind, i.qty, i.slot]), [['book.math', 50, 0], ['book.math', 10, 1]]);
  c.give(a, 'book.math', 5, { bound: true });
  bag = c.items(a, 'bag');
  assert.deepEqual(bag.map((i) => [i.qty, i.slot, i.bound]), [[50, 0, false], [10, 1, false], [5, 2, true]]);
  c.give(a, 'book.math', 45);
  bag = c.items(a, 'bag');
  assert.deepEqual(bag.map((i) => [i.qty, i.slot, i.bound]), [[50, 0, false], [50, 1, false], [5, 2, true], [5, 3, false]]);
  // One ledger row per grant (one effect, one kind), however many stacks it spread over.
  const rows = c.ledger(a);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.map((r) => r.qty_delta), [30, 30, 5, 45]);
  // Every item row points at the ledger row that created it.
  for (const r of c.db.prepare('SELECT origin FROM econ_items WHERE holder = ?').all(a)) {
    assert.ok(rows.some((l) => l.id === r.origin));
  }
  c.clean();
});

test('grant: full bag goes to pending; soft cap refuses non-system grants only', () => {
  const c = setup();
  const a = c.acct('a');
  const tops = wearItems().map((w) => w.id);
  for (let i = 0; i < 45; i++) c.give(a, tops[i % tops.length], 1);
  assert.equal(c.items(a, 'bag').length, 45);
  for (let i = 0; i < PENDING_SOFT_CAP; i++) c.give(a, tops[i % tops.length], 1);
  assert.equal(c.items(a, 'pending').length, PENDING_SOFT_CAP);
  const before = c.econ.stateOf(a);
  const refused = c.econ.grant(a, 'chest.book', 1, { ledgerKind: 'task_reward', silver: 25 });
  assert.deepEqual(refused, { ok: false, code: 'pending_full' });
  assert.deepEqual(c.econ.stateOf(a), before, 'a refusal changes nothing');
  const sys = c.econ.grant(a, 'chest.book', 1, { ledgerKind: 'starter', system: true });
  assert.equal(sys.ok, true);
  assert.equal(sys.pending, 1);
  assert.equal(c.items(a, 'pending').length, PENDING_SOFT_CAP + 1);
  // Bag has room again: a non-system grant lands in the bag even with Pending over the cap.
  const one = c.items(a, 'bag')[0];
  assert.equal(c.econ.destroy(a, one.id, 1).ok, true);
  const ok = c.econ.grant(a, 'chest.book', 1, { ledgerKind: 'task_reward' });
  assert.equal(ok.ok, true);
  assert.equal(ok.pending, 0);
  c.clean();
});

test('claimPending: into stacks and free slots; bag_full when nothing fits', () => {
  const c = setup();
  const a = c.acct('a');
  const tops = wearItems().map((w) => w.id);
  for (let i = 0; i < 45; i++) c.give(a, tops[i % tops.length], 1);
  c.give(a, 'book.nres', 7);
  const pend = c.items(a, 'pending')[0];
  assert.equal(pend.qty, 7);
  assert.deepEqual(c.econ.claimPending(a, pend.id), { ok: false, code: 'bag_full' });
  const out = c.items(a, 'bag')[4];
  c.econ.destroy(a, out.id, 1);
  const r = c.econ.claimPending(a, pend.id);
  assert.equal(r.ok, true);
  assert.equal(r.moved, 7);
  const moved = c.econ.stateOf(a).items.find((i) => i.id === pend.id);
  assert.equal(moved.place, 'bag');
  assert.equal(moved.slot, out.slot);
  assert.equal(c.items(a, 'pending').length, 0);
  assert.deepEqual(c.econ.claimPending(a, pend.id), { ok: false, code: 'no_item' });
  c.clean();
});

test('open chest: seeded roll, ledger rows per kind, pity honoured, bound when bind_contents', () => {
  const c = setup({ seed: 42 });
  const a = c.acct('a');
  c.give(a, 'chest.book', 3);
  const chest = c.items(a, 'bag')[0];
  const expected = rollBookChest({ rng: seededRng(42), need: null, pity: null });
  const r = c.econ.openContainer(a, chest.id, {});
  assert.equal(r.ok, true);
  assert.deepEqual(r.opened, expected.map((d) => ({ kind: d.id, qty: d.qty })));
  assert.equal(r.bound, false);
  const rows = c.ledger(a).filter((l) => l.kind === 'chest_open');
  assert.deepEqual(rows[0] && pick(rows[0], LROW),
    { kind: 'chest_open', item_kind: 'chest.book', qty_delta: -1, silver_delta: 0, dept_id: null, pass_delta: 0 });
  assert.deepEqual(rows.slice(1).map((l) => [l.item_kind, l.qty_delta]), expected.map((d) => [d.id, d.qty]));
  assert.equal(c.econ.stateOf(a).items.find((i) => i.id === chest.id).qty, 2);
  assert.ok(c.items(a, 'bag').filter((i) => i.kind.startsWith('book.')).every((i) => !i.bound));

  // Pity: the first book is always from the pity departments.
  for (let i = 0; i < 2; i++) {
    const p = c.econ.openContainer(a, chest.id, { need: {}, pity: { nursing: 2 } });
    assert.equal(p.ok, true);
    assert.ok(p.opened.some((d) => d.kind === 'book.nursing'), JSON.stringify(p.opened));
  }
  assert.equal(c.econ.stateOf(a).items.find((i) => i.id === chest.id), undefined, 'last chest row is deleted');

  // A merged (bound + bind_contents) chest gives bound books.
  c.give(a, 'chest.book', 1, { bound: true, bindContents: true });
  const bc = c.items(a, 'bag').find((i) => i.kind === 'chest.book');
  const b = c.econ.openContainer(a, bc.id, {});
  assert.equal(b.ok, true);
  assert.equal(b.bound, true);
  for (const d of b.opened) {
    assert.ok(c.items(a).some((i) => i.kind === d.kind && i.bound), d.kind);
  }
  c.clean();
});

test('open box: exactly one clothing piece, chest_open rows (as spec 8.1); non-containers refused', () => {
  const c = setup({ seed: 7 });
  const a = c.acct('a');
  c.give(a, 'box.wear', 1);
  c.give(a, 'book.cse', 1);
  const [box, book] = c.items(a, 'bag');
  const r = c.econ.openContainer(a, box.id, {});
  assert.equal(r.ok, true);
  assert.equal(r.opened.length, 1);
  assert.equal(r.opened[0].qty, 1);
  assert.ok(r.opened[0].kind.startsWith('wear.'));
  const rows = c.ledger(a).filter((l) => l.kind === 'chest_open');
  assert.deepEqual(rows.map((l) => [l.item_kind, l.qty_delta]), [['box.wear', -1], [r.opened[0].kind, 1]]);
  assert.deepEqual(c.econ.openContainer(a, book.id, {}), { ok: false, code: 'no_use', reason: 'not_container' });
  assert.deepEqual(c.econ.openContainer(a, 99999, {}), { ok: false, code: 'no_item' });
  const b = c.acct('b');
  assert.deepEqual(c.econ.openContainer(b, book.id, {}), { ok: false, code: 'no_item' }, 'not the owner');
  c.clean();
});

test('read: no_use reasons, book to pass with a read row; usePassInTx', () => {
  const c = setup();
  const a = c.acct('a');
  c.give(a, 'book.nursing', 6);
  const book = c.items(a, 'bag')[0];
  const ctx = { enrolled: true, grandfathered: false, sessionsLeft: 4 };
  assert.deepEqual(c.econ.readBook(a, book.id, { ...ctx, enrolled: false }), { ok: false, code: 'no_use', reason: 'not_enrolled' });
  assert.deepEqual(c.econ.readBook(a, book.id, { ...ctx, grandfathered: true }), { ok: false, code: 'no_use', reason: 'grandfathered' });
  assert.deepEqual(c.econ.readBook(a, book.id, { ...ctx, sessionsLeft: 0 }), { ok: false, code: 'no_use', reason: 'no_sessions_left' });
  const r = c.econ.readBook(a, book.id, { ...ctx, sessionsLeft: 1 });
  assert.deepEqual(r, { ok: true, deptId: 'nursing', passes: 1 });
  assert.deepEqual(c.econ.readBook(a, book.id, { ...ctx, sessionsLeft: 1 }), { ok: false, code: 'no_use', reason: 'enough_passes' });
  assert.deepEqual(pick(c.ledger(a).at(-1), LROW),
    { kind: 'read', item_kind: 'book.nursing', qty_delta: -1, silver_delta: 0, dept_id: 'nursing', pass_delta: 1 });
  for (let i = 0; i < 3; i++) assert.equal(c.econ.readBook(a, book.id, ctx).ok, true);
  assert.equal(c.econ.stateOf(a).passes.nursing, PASS_CAP);
  assert.deepEqual(c.econ.readBook(a, book.id, { ...ctx, sessionsLeft: 9 }), { ok: false, code: 'no_use', reason: 'enough_passes' });
  c.give(a, 'chest.book', 1);
  const chest = c.items(a, 'bag').find((i) => i.kind === 'chest.book');
  assert.deepEqual(c.econ.readBook(a, chest.id, ctx), { ok: false, code: 'no_use', reason: 'not_book' });
  c.clean();

  assert.equal(c.year.tx(() => c.econ.usePassInTx(a, 'nursing')), true);
  assert.equal(c.econ.stateOf(a).passes.nursing, PASS_CAP - 1);
  assert.deepEqual(pick(c.ledger(a).at(-1), LROW),
    { kind: 'pass_use', item_kind: null, qty_delta: 0, silver_delta: 0, dept_id: 'nursing', pass_delta: -1 });
  assert.equal(c.year.tx(() => c.econ.usePassInTx(a, 'math')), false);
  const n = c.ledger(a).length;
  for (let i = 0; i < 3; i++) assert.equal(c.econ.usePass(a, 'nursing'), true);
  assert.equal(c.econ.usePass(a, 'nursing'), false);
  assert.equal(c.ledger(a).length, n + 3);
  assert.equal(c.econ.stateOf(a).passes.nursing, undefined);
  c.clean();
});

test('wear: swap with the worn piece into the vacated slot; unwear; worn items cannot be destroyed', () => {
  const c = setup();
  const a = c.acct('a');
  const tops = wearItems().filter((w) => w.wearSlot === 'top');
  c.give(a, 'book.math', 1);
  c.give(a, tops[0].id, 1);
  c.give(a, tops[1].id, 1);
  const [book, t1, t2] = c.items(a, 'bag');
  const rev0 = c.econ.stateOf(a).rev;
  assert.deepEqual(c.econ.wear(a, t1.id), { ok: true, wearSlot: 'top', kind: tops[0].id, swapped: null });
  assert.ok(c.econ.stateOf(a).rev > rev0);
  const r = c.econ.wear(a, t2.id);
  assert.equal(r.ok, true);
  assert.equal(r.swapped, t1.id);
  const st = c.econ.stateOf(a);
  const w1 = st.items.find((i) => i.id === t1.id);
  const w2 = st.items.find((i) => i.id === t2.id);
  assert.deepEqual([w1.place, w1.slot, w1.wearSlot], ['bag', t2.slot, null]);
  assert.deepEqual([w2.place, w2.slot, w2.wearSlot], ['worn', null, 'top']);
  assert.deepEqual(c.econ.wear(a, book.id), { ok: false, code: 'no_use', reason: 'not_wear' });
  assert.deepEqual(c.econ.wear(a, t2.id), { ok: false, code: 'worn' });
  assert.deepEqual(c.econ.destroy(a, t2.id, 1), { ok: false, code: 'worn' });
  assert.deepEqual(c.econ.move(a, t2.id, 10), { ok: false, code: 'worn' });
  assert.deepEqual(c.econ.unwear(a, 'bottom'), { ok: false, code: 'no_item' });
  const u = c.econ.unwear(a, 'top');
  assert.deepEqual(u, { ok: true, wearSlot: 'top', itemId: t2.id, slot: 1 });
  // Wear/unwear write no ledger rows.
  assert.equal(c.ledger(a).length, 3);
  // Unwear into a full bag.
  c.econ.wear(a, t2.id);
  c.give(a, 'book.cse', 43 * 50);
  assert.equal(c.items(a, 'bag').length, 45);
  assert.deepEqual(c.econ.unwear(a, 'top'), { ok: false, code: 'bag_full' });
  c.clean();
});

test('move: move, split, merge, swap; slots limited to bought pages', () => {
  const c = setup();
  const a = c.acct('a');
  c.give(a, 'book.math', 30);
  c.give(a, 'book.cse', 5);
  const [m, s] = c.items(a, 'bag');
  assert.deepEqual(c.econ.move(a, m.id, 45), { ok: false, code: 'bad_slot' });
  assert.deepEqual(c.econ.move(a, m.id, -1), { ok: false, code: 'bad_slot' });
  assert.deepEqual(c.econ.move(a, m.id, 4, 31), { ok: false, code: 'bad_args' });
  // split
  let r = c.econ.move(a, m.id, 10, 12);
  assert.equal(r.ok, true);
  let bag = c.items(a, 'bag');
  assert.deepEqual(bag.map((i) => [i.kind, i.qty, i.slot]), [['book.math', 18, 0], ['book.cse', 5, 1], ['book.math', 12, 10]]);
  const split = bag.find((i) => i.slot === 10);
  assert.equal(r.itemId, split.id, 'a split returns the new row');
  assert.equal(r.from, m.id);
  // merge back
  r = c.econ.move(a, split.id, 0);
  assert.equal(r.ok, true);
  bag = c.items(a, 'bag');
  assert.deepEqual(bag.map((i) => [i.kind, i.qty, i.slot]), [['book.math', 30, 0], ['book.cse', 5, 1]]);
  // swap with another kind
  r = c.econ.move(a, m.id, 1);
  assert.equal(r.swapped, s.id);
  bag = c.items(a, 'bag');
  assert.deepEqual(bag.map((i) => [i.kind, i.slot]), [['book.cse', 0], ['book.math', 1]]);
  // partial split onto another kind is refused
  assert.deepEqual(c.econ.move(a, m.id, 0, 3), { ok: false, code: 'bad_slot' });
  // move to an empty slot
  assert.equal(c.econ.move(a, s.id, 44).ok, true);
  // a grant tops the stack up to 50, the rest takes the first free slot; a move onto a full stack swaps
  c.give(a, 'book.math', 40);
  bag = c.items(a, 'bag').filter((i) => i.kind === 'book.math');
  assert.deepEqual(bag.map((i) => [i.qty, i.slot]), [[20, 0], [50, 1]]);
  r = c.econ.move(a, bag[0].id, bag[1].slot);
  assert.equal(r.swapped, bag[1].id);
  assert.equal(c.econ.destroy(a, bag[1].id, 5).ok, true);
  r = c.econ.move(a, bag[0].id, 0, 10);
  assert.equal(r.moved, 5, 'merge only up to the stack size');
  assert.deepEqual(c.items(a, 'bag').filter((i) => i.kind === 'book.math').map((i) => [i.qty, i.slot]), [[50, 0], [15, 1]]);
  // bound does not merge into unbound
  c.give(a, 'book.math', 3, { bound: true });
  const bnd = c.items(a, 'bag').find((i) => i.bound);
  const free = c.items(a, 'bag').find((i) => i.kind === 'book.math' && !i.bound);
  c.econ.move(a, free.id, 20, 10);
  r = c.econ.move(a, bnd.id, free.slot);
  assert.equal(r.swapped, free.id);
  assert.equal(c.ledger(a).filter((l) => l.kind === 'admin').length, 4, 'moves write no ledger rows');
  c.clean();
});

test('sort: packs from slot 0, orders by catalogue, merges partial stacks', () => {
  const c = setup();
  const a = c.acct('a');
  const top = wearItems('common')[0].id;
  c.give(a, top, 1);
  c.give(a, 'book.math', 10);
  c.give(a, 'chest.book', 2);
  c.give(a, 'book.math', 4, { bound: true });
  const mathRow = c.items(a, 'bag').find((i) => i.kind === 'book.math' && !i.bound);
  c.econ.move(a, mathRow.id, 30, 3);
  c.econ.move(a, mathRow.id, 40);
  assert.equal(c.items(a, 'bag').filter((i) => i.kind === 'book.math' && !i.bound).length, 2);
  assert.equal(c.econ.sort(a).ok, true);
  const bag = c.items(a, 'bag');
  assert.deepEqual(bag.map((i) => [i.slot, i.kind, i.qty, i.bound]), [
    [0, 'chest.book', 2, false],
    [1, 'book.math', 10, false],
    [2, 'book.math', 4, true],
    [3, top, 1, false],
  ]);
  c.clean();
});

test('destroy: bag only, qty checked, destroy row', () => {
  const c = setup();
  const a = c.acct('a');
  c.give(a, 'book.journalism', 5);
  const b = c.items(a, 'bag')[0];
  assert.deepEqual(c.econ.destroy(a, b.id, 6), { ok: false, code: 'bad_args' });
  assert.deepEqual(c.econ.destroy(a, b.id, 0), { ok: false, code: 'bad_args' });
  assert.deepEqual(c.econ.destroy(a, b.id, 3), { ok: true, kind: 'book.journalism', qty: 3 });
  assert.deepEqual(pick(c.ledger(a).at(-1), LROW),
    { kind: 'destroy', item_kind: 'book.journalism', qty_delta: -3, silver_delta: 0, dept_id: null, pass_delta: 0 });
  assert.equal(c.econ.destroy(a, b.id, 2).ok, true);
  assert.deepEqual(c.econ.destroy(a, b.id, 1), { ok: false, code: 'no_item' });
  c.clean();
});

test('counter sell: unbound books only, daily cap from today\'s rows, +8 each', () => {
  const c = setup();
  const a = c.acct('a');
  c.give(a, 'book.econ', 20);
  c.give(a, 'book.geology', 3, { bound: true });
  c.give(a, wearItems('common')[0].id, 1);
  const day = '2026-12-05';
  assert.deepEqual(c.econ.counterSell(a, 'book.geology', 1, day), { ok: false, code: 'bound' });
  assert.deepEqual(c.econ.counterSell(a, wearItems('common')[0].id, 1, day), { ok: false, code: 'bad_args' });
  assert.deepEqual(c.econ.counterSell(a, 'book.math', 1, day), { ok: false, code: 'no_item' });
  const r = c.econ.counterSell(a, 'book.econ', 4, day);
  assert.deepEqual(r, { ok: true, kind: 'book.econ', qty: 4, silver: 4 * COUNTER.bookPrice, soldToday: 4 });
  assert.deepEqual(pick(c.ledger(a).at(-1), LROW),
    { kind: 'counter_sell', item_kind: 'book.econ', qty_delta: -4, silver_delta: 32, dept_id: null, pass_delta: 0 });
  assert.deepEqual(c.econ.counterSell(a, 'book.econ', 3, day), { ok: false, code: 'daily_cap', left: 2 });
  assert.equal(c.econ.counterSell(a, 'book.econ', 2, day).ok, true);
  assert.deepEqual(c.econ.counterSell(a, 'book.econ', 1, day), { ok: false, code: 'daily_cap', left: 0 });
  assert.equal(c.econ.counterSell(a, 'book.econ', COUNTER.dailyBooks, '2026-12-06').ok, true);
  assert.equal(c.econ.stateOf(a).silver, 12 * COUNTER.bookPrice);
  c.clean();
});

test('store buy: this week\'s rack only, at store price; not_enough_silver; bag_full', () => {
  const c = setup();
  const a = c.acct('a');
  const week = '2026-11-30';
  const rack = storeRack(week);
  const off = wearItems('common').find((w) => !rack.some((r) => r.id === w.id));
  c.give(a, 'chest.book', 1, { silver: 300 });
  assert.deepEqual(c.econ.storeBuy(a, off.id, week), { ok: false, code: 'not_in_rack' });
  assert.deepEqual(c.econ.storeBuy(a, wearItems('rare')[0].id, week), { ok: false, code: 'not_in_rack' });
  const piece = rack[0];
  const r = c.econ.storeBuy(a, piece.id, week);
  assert.deepEqual(r, { ok: true, kind: piece.id, price: piece.storePrice });
  assert.deepEqual(pick(c.ledger(a).at(-1), LROW),
    { kind: 'store_buy', item_kind: piece.id, qty_delta: 1, silver_delta: -piece.storePrice, dept_id: null, pass_delta: 0 });
  const left = c.econ.stateOf(a).silver;
  const dear = rack.find((p) => p.storePrice > left);
  if (dear) assert.deepEqual(c.econ.storeBuy(a, dear.id, week), { ok: false, code: 'not_enough_silver' });
  c.give(a, 'book.cse', 43 * 50, { silver: 1000 });
  assert.equal(c.items(a, 'bag').length, 45);
  assert.deepEqual(c.econ.storeBuy(a, rack[1].id, week), { ok: false, code: 'bag_full' });
  c.clean();
});

test('page buy: 2,000 then 6,000; slots grow; page_max', () => {
  const c = setup();
  const a = c.acct('a');
  assert.deepEqual(c.econ.pageBuy(a), { ok: false, code: 'not_enough_silver' });
  c.give(a, 'chest.book', 1, { silver: PAGE_PRICES[1] + PAGE_PRICES[2] });
  const chest = c.items(a, 'bag')[0];
  assert.deepEqual(c.econ.move(a, chest.id, 60), { ok: false, code: 'bad_slot' });
  assert.deepEqual(c.econ.pageBuy(a), { ok: true, pages: 2, price: PAGE_PRICES[1] });
  assert.deepEqual(pick(c.ledger(a).at(-1), LROW),
    { kind: 'page_buy', item_kind: null, qty_delta: 0, silver_delta: -PAGE_PRICES[1], dept_id: null, pass_delta: 0 });
  assert.equal(c.econ.move(a, chest.id, 60).ok, true);
  assert.deepEqual(c.econ.pageBuy(a), { ok: true, pages: 3, price: PAGE_PRICES[2] });
  assert.deepEqual(c.econ.pageBuy(a), { ok: false, code: 'page_max' });
  assert.equal(c.econ.stateOf(a).silver, 0);
  c.clean();
});

test('enrolment rows: 4 then load_full; grandfathered beyond 4; unenrol', () => {
  const c = setup();
  const a = c.acct('a');
  for (const id of ['math-1', 'cse-1', 'english-1', 'nres-1']) assert.equal(c.econ.enrol(a, id).ok, true);
  assert.deepEqual(c.econ.enrol(a, 'econ-1'), { ok: false, code: 'load_full' });
  assert.deepEqual(c.econ.enrol(a, 'math-1'), { ok: true, courseId: 'math-1', already: true });
  assert.deepEqual((grand(c, a, 'nursing-1'), c.econ.enrol(a, 'nursing-1')), { ok: true, courseId: 'nursing-1', grandfathered: true });
  assert.deepEqual(c.econ.enrol(a, 'nope-1'), { ok: false, code: 'bad_args' });
  assert.equal(c.econ.enrolled(a).length, 5);
  assert.deepEqual(c.econ.unenrol(a, 'econ-1'), { ok: false, code: 'not_enrolled' });
  assert.equal(c.econ.unenrol(a, 'cse-1').ok, true);
  assert.equal(c.econ.enrol(a, 'econ-1').ok, true);
  assert.deepEqual(c.econ.stateOf(a).enrol.find((e) => e.courseId === 'nursing-1'), { courseId: 'nursing-1', grandfathered: true });
  assert.equal(c.ledger(a).length, 0, 'enrolment writes no ledger rows');
  c.clean();
});

test('enrol rules in the store: needs_major, prereq_required, course_already_completed, dept_enrolled, load_full, bad_args', () => {
  const c = setup();
  const u = c.acct('undeclared', null);
  assert.deepEqual(c.econ.enrol(u, 'math-1'), { ok: false, code: 'needs_major' });
  assert.equal((grand(c, u, 'math-1'), c.econ.enrol(u, 'math-1')).ok, true, 'grandfathered needs no major');
  const a = c.acct('a');
  assert.deepEqual((grand(c, a, 'math-2'), c.econ.enrol(a, 'math-2')), { ok: false, code: 'prereq_required' });
  c.db.prepare('DELETE FROM econ_grandfather WHERE holder = ?').run(a);
  const before = dumpAll(c.db);
  assert.deepEqual(c.econ.enrol(a, 'math-2'), { ok: false, code: 'prereq_required' });
  assert.deepEqual(c.econ.enrol(a, 'nope-1'), { ok: false, code: 'bad_args' });
  assert.deepEqual(c.econ.enrol(a, 'MATH-1'), { ok: false, code: 'bad_args' });
  assert.equal(dumpAll(c.db), before, 'refusals write nothing');
  assert.equal(c.econ.enrol(a, 'math-1').ok, true);
  // math-1 completes in YEAR (the reward hook has not removed the row yet): math-2 is now past its prerequisite,
  // but the department already has an enrolled course.
  completeCourse(c, a, 'math-1');
  assert.deepEqual(c.econ.enrol(a, 'math-2'), { ok: false, code: 'dept_enrolled' });
  c.econ.courseReward(a, 'math-1');
  assert.deepEqual(c.econ.enrol(a, 'math-1'), { ok: false, code: 'course_already_completed' });
  assert.equal(c.econ.enrol(a, 'math-2').ok, true);
  for (const id of ['cse-1', 'english-1', 'nres-1']) assert.equal(c.econ.enrol(a, id).ok, true);
  assert.deepEqual(c.econ.enrol(a, 'econ-1'), { ok: false, code: 'load_full' });
  assert.equal((grand(c, a, 'econ-1'), c.econ.enrol(a, 'econ-1')).ok, true);
  c.clean();
});

test('grandfather pass runs once and marks rows grandfathered', () => {
  const c = setup();
  const a = c.acct('a');
  assert.equal(c.econ.enrol(a, 'math-1').ok, true);
  assert.deepEqual(c.econ.enrolled(a).map((e) => [e.courseId, e.grandfathered]), [['math-1', false]]);
  // math-1 already has a row: the ON CONFLICT path upgrades it to grandfathered.
  const r = c.econ.grandfatherPass([{ holderId: a, courseId: 'math-1' }, { holderId: a, courseId: 'cse-3' }, { holderId: 999, courseId: 'cse-1' }]);
  assert.deepEqual(r, { ok: true, ran: true, count: 2 });
  assert.ok(c.econ.meta('gate_on_at'));
  assert.deepEqual(c.econ.enrolled(a).map((e) => [e.courseId, e.grandfathered]).sort(), [['cse-3', true], ['math-1', true]]);
  assert.deepEqual(c.econ.grandfatherPass([{ holderId: a, courseId: 'nres-2' }]), { ok: true, ran: false, count: 0 });
  c.clean();
});

test('study tasks roll (D1): three open, refill on claim with the next seq, no repeated open place, dwell 3 s', () => {
  const c = setup();
  const a = c.acct('a');
  assert.deepEqual(c.econ.fillTasks(a, c.now()), { ok: true, added: 0 }, 'nothing enrolled: no tasks');
  const open = withTasks(c, a, ['math-1', 'nursing-1']);
  assert.deepEqual(open.map((t) => t.seq), [1, 2, 3]);
  assert.equal(new Set(open.map((t) => t.place)).size, 3);
  assert.deepEqual(c.econ.fillTasks(a, c.now()), { ok: true, added: 0 }, 'already three');

  const t = c.now();
  assert.deepEqual(c.econ.claimTask(a, 1, t), { ok: false, code: 'too_soon_at_place' });
  assert.deepEqual(c.econ.claimTask(a, 0, t), { ok: false, code: 'bad_args' });
  assert.deepEqual(c.econ.claimTask(a, 99, t), { ok: false, code: 'no_task' });
  assert.equal(c.econ.markArrived(a, 1, t).arrivedAt, t);
  assert.equal(c.econ.markArrived(a, 1, t + 2000).arrivedAt, t, 'first arrival is kept');
  assert.deepEqual(c.econ.markArrived(a, 99, t), { ok: false, code: 'no_task' });
  assert.deepEqual(c.econ.claimTask(a, 1, t + TASK_DWELL_MS - 1), { ok: false, code: 'too_soon_at_place' });
  const r = c.econ.claimTask(a, 1, t + TASK_DWELL_MS);
  assert.deepEqual(r, { ok: true, taskId: 1, chest: 1, silver: 25, xp: 20, pending: 0, deedKey: `e:t:${a}:1` });
  assert.deepEqual(pick(c.ledger(a).at(-1), LROW),
    { kind: 'task_reward', item_kind: 'chest.book', qty_delta: 1, silver_delta: 25, dept_id: null, pass_delta: 0 });
  assert.equal(c.ledger(a).at(-1).note, `2026-12-05#1 e:t:${a}:1`, 'a paid claim names its XP deed');
  assert.deepEqual(c.econ.claimTask(a, 1, t + 60000), { ok: false, code: 'no_task' }, 'a claimed task is gone');
  const after = c.econ.openTasks(a);
  assert.deepEqual(after.map((x) => x.seq), [2, 3, 4], 'refilled at once with the next seq');
  assert.equal(new Set(after.map((x) => x.place)).size, 3, 'the new task avoids the open places');
  assert.equal(c.econ.stateOf(a).tasksDone, 1);
  // clearArrived resets the dwell timer.
  c.econ.markArrived(a, 2, t);
  c.econ.clearArrived(a, 2);
  assert.deepEqual(c.econ.claimTask(a, 2, t + 30000), { ok: false, code: 'too_soon_at_place' });

  // A long run of claims never repeats an open place and keeps exactly three open.
  for (let i = 0; i < 60; i++) {
    c.advance(TASK_MIN_GAP_MS);
    const seq = c.econ.openTasks(a)[i % 3].seq;
    assert.equal(claimAt(c, a, seq).ok, true);
    const now = c.econ.openTasks(a);
    assert.equal(now.length, 3);
    assert.equal(new Set(now.map((x) => x.place)).size, 3);
  }
  c.clean();
});

test('study tasks: no expiry at Reno midnight, a dropped course keeps its task, enrolling fills empty places', () => {
  const c = setup();
  const a = c.acct('a');
  const open = withTasks(c, a, ['cse-1']);
  c.advance(3 * DAY);
  assert.deepEqual(c.econ.openTasks(a), open, 'days later the same open tasks');
  assert.deepEqual(c.econ.fillTasks(a, c.now()), { ok: true, added: 0 });
  assert.equal(c.econ.unenrol(a, 'cse-1').ok, true);
  assert.deepEqual(c.econ.openTasks(a), open, 'dropping keeps the open tasks');
  // With nothing enrolled a claim works, but no new task fills the place.
  assert.equal(claimAt(c, a, open[0].seq).ok, true);
  assert.equal(c.econ.openTasks(a).length, 2);
  assert.equal(c.econ.enrol(a, 'math-1').ok, true);
  // The one enrolment writer refilled already.
  assert.equal(c.econ.openTasks(a).length, 3);
  assert.deepEqual(c.econ.fillTasks(a, c.now()), { ok: true, added: 0 });
  assert.equal(c.econ.openTasks(a).at(-1).deptId, 'math');
  // Undeclared holders get no tasks (a grandfathered row needs no major).
  const u = c.acct('u', null);
  assert.equal((grand(c, u, 'math-1'), c.econ.enrol(u, 'math-1')).ok, true);
  assert.deepEqual(c.econ.fillTasks(u, c.now()), { ok: true, added: 0 });
  assert.deepEqual(c.econ.openTasks(u), []);
  c.clean();
});

test('study tasks: 20 s between claims (task_too_soon with retryMs), the gap counts across tasks', () => {
  const c = setup();
  const a = c.acct('a');
  const open = withTasks(c, a, ['math-1']);
  for (const x of open) c.econ.markArrived(a, x.seq, c.now());
  c.advance(TASK_DWELL_MS);
  const t = c.now();
  assert.equal(c.econ.claimTask(a, open[0].seq, t).ok, true);
  assert.deepEqual(c.econ.taskCaps(a, t), { bonusLeft: TASK_BONUS_PER_DAY - 1, readyAt: t + TASK_MIN_GAP_MS });
  assert.deepEqual(c.econ.claimTask(a, open[1].seq, t), { ok: false, code: 'task_too_soon', retryMs: TASK_MIN_GAP_MS });
  assert.deepEqual(c.econ.claimTask(a, open[1].seq, t + 19999), { ok: false, code: 'task_too_soon', retryMs: 1 });
  // A clock that went backwards waits at most one gap.
  assert.deepEqual(c.econ.claimTask(a, open[1].seq, t - 5 * DAY), { ok: false, code: 'task_too_soon', retryMs: TASK_MIN_GAP_MS });
  // Spec 9: retryMs and taskReadyAt both use the capped wait, so a clock set back 60 s reports 20 s while the gap still ends at t + 20 s.
  assert.deepEqual(c.econ.claimTask(a, open[1].seq, t - 60000), { ok: false, code: 'task_too_soon', retryMs: TASK_MIN_GAP_MS });
  assert.equal(c.econ.taskCaps(a, t - 60000).readyAt, t - 60000 + TASK_MIN_GAP_MS);
  assert.equal(c.econ.claimTask(a, open[1].seq, t - 60000 + TASK_MIN_GAP_MS).code, 'task_too_soon', 'the reported time is not the real end');
  assert.equal(c.econ.claimTask(a, open[1].seq, t + TASK_MIN_GAP_MS).ok, true);
  assert.deepEqual(c.econ.taskCaps(a, t + 2 * TASK_MIN_GAP_MS), { bonusLeft: TASK_BONUS_PER_DAY - 2, readyAt: 0 });
  c.clean();
});

test('study tasks: the bonus on exactly the first 3 claims of each Reno day, chests on every claim', () => {
  const c = setup();
  const a = c.acct('a');
  withTasks(c, a, ['math-1', 'cse-1']);
  const claims = [];
  for (let i = 0; i < 5; i++) {
    c.advance(TASK_MIN_GAP_MS);
    claims.push(claimAt(c, a, c.econ.openTasks(a)[0].seq));
  }
  assert.deepEqual(claims.map((r) => [r.chest, r.silver, r.xp]), [[1, 25, 20], [1, 25, 20], [1, 25, 20], [1, 0, 0], [1, 0, 0]]);
  // The deed key is fixed from the claiming holder and seq at the first commit (stored with the result); none unpaid.
  assert.deepEqual(claims.map((r) => r.deedKey), [...claims.slice(0, 3).map((r) => `e:t:${a}:${r.taskId}`), null, null]);
  assert.equal(c.econ.taskCaps(a, c.now()).bonusLeft, 0);
  c.advance(DAY);
  assert.equal(c.econ.taskCaps(a, c.now()).bonusLeft, 3, 'resets the next Reno day');
  const next = claimAt(c, a, c.econ.openTasks(a)[0].seq);
  assert.deepEqual([next.chest, next.silver, next.xp], [1, 25, 20]);
  const rows = c.ledger(a).filter((l) => l.kind === 'task_reward');
  assert.equal(rows.length, 6);
  assert.equal(rows.reduce((s, l) => s + l.qty_delta, 0), 6);
  assert.equal(rows.reduce((s, l) => s + l.silver_delta, 0), 4 * 25);
  assert.equal(new Set(rows.map((l) => l.note)).size, 6, 'one note per claim: <dayKey>#<seq>');
  assert.equal(c.econ.stateOf(a).tasksDone, 6);
  c.clean();
});

test('study task claim refuses pending_full and changes nothing', () => {
  const c = setup();
  const a = c.acct('a');
  const tops = wearItems().map((w) => w.id);
  for (let i = 0; i < 45 + PENDING_SOFT_CAP; i++) c.give(a, tops[i % tops.length], 1);
  const open = withTasks(c, a, ['cse-1']);
  c.econ.markArrived(a, open[2].seq, c.now());
  const before = c.econ.stateOf(a);
  const beforeTasks = c.econ.openTasks(a);
  assert.deepEqual(c.econ.claimTask(a, open[2].seq, c.now() + 5000), { ok: false, code: 'pending_full' });
  assert.deepEqual(c.econ.stateOf(a), before);
  assert.deepEqual(c.econ.openTasks(a), beforeTasks);
  assert.equal(c.econ.taskCaps(a, c.now() + 5000).readyAt, 0, 'a refused claim does not start the gap');
  c.clean();
});

test('session chest (D3): one per counted session, idempotent per session row, always lands, declared holders only', () => {
  const c = setup();
  const a = c.acct('a');
  // A full bag with the Pending soft cap reached: a session chest still lands (system placement).
  const tops = wearItems().map((w) => w.id);
  for (let i = 0; i < 45 + PENDING_SOFT_CAP; i++) c.give(a, tops[i % tops.length], 1);
  const r1 = c.year.tx(() => c.econ.sessionChestInTx(a, 'math-1', c.now()));
  assert.equal(r1.ok, true);
  assert.equal(r1.granted, true);
  assert.equal(r1.note, 'math-1#1');
  assert.equal(r1.pending, 1);
  assert.deepEqual(pick(c.ledger(a).at(-1), LROW),
    { kind: 'session_chest', item_kind: 'chest.book', qty_delta: 1, silver_delta: 0, dept_id: null, pass_delta: 0 });
  // The same session (its row not written yet) grants nothing twice.
  assert.deepEqual(c.year.tx(() => c.econ.sessionChestInTx(a, 'math-1', c.now())), { ok: true, granted: false, reason: 'paid' });
  // YEAR writes the session row in the same transaction, right after the hook.
  addSession(c, a, 'math-1', '2026-12-05');
  c.clean();
  const r2 = c.year.tx(() => c.econ.sessionChestInTx(a, 'math-1', c.now()));
  assert.equal(r2.note, 'math-1#2');
  addSession(c, a, 'math-1', 'x-2');
  // A rolled-back session takes its chest with it.
  const ledgerBefore = c.ledger(a).length;
  assert.throws(() => c.year.tx(() => { c.econ.sessionChestInTx(a, 'math-1', c.now()); throw new Error('refused'); }), /refused/);
  assert.equal(c.ledger(a).length, ledgerBefore);
  // Undeclared: no chest.
  const u = c.acct('u', null);
  assert.deepEqual(c.year.tx(() => c.econ.sessionChestInTx(u, 'math-1', c.now())), { ok: true, granted: false, reason: 'undeclared' });
  assert.equal(c.ledger(u).length, 0);
  assert.deepEqual(c.econ.sessionChest(a, 'nope-1', c.now()), { ok: false, code: 'bad_args' });
  assert.equal(c.econ.lastSessionChest(a), c.ledger(a).filter((l) => l.kind === 'session_chest').at(-1).id);
  assert.equal(c.econ.lastSessionChest(u), null);
  c.clean();
  // Invariants catch a duplicate note and more chests than sessions.
  c.db.prepare(`INSERT INTO econ_ledger (holder, at, kind, item_kind, qty_delta, note)
    VALUES (?, 0, 'session_chest', 'chest.book', 1, 'math-1#2')`).run(a);
  const types = c.econ.checkInvariants().map((p) => p.type);
  assert.ok(types.includes('session_chest_twice'), JSON.stringify(types));
  assert.ok(types.includes('session_chest_sessions'), JSON.stringify(types));
  c.db.prepare(`INSERT INTO econ_ledger (holder, at, kind, item_kind, qty_delta, silver_delta, note)
    VALUES (?, 0, 'session_chest', 'chest.book', 1, 5, 'math-1#9')`).run(a);
  assert.ok(c.econ.checkInvariants().some((p) => p.type === 'session_chest_row'));
});

test('starter once; welcome only for holders created before econ_launch_at; course reward once + enrol removed', () => {
  const c = setup({ econDelayMs: 60000 });
  const old = Number(c.pre.account.id);
  const a = c.acct('new');
  assert.deepEqual(c.econ.starter(a), { ok: true, granted: true, chests: STARTER_GRANT.chests, silver: STARTER_GRANT.silver });
  assert.deepEqual(pick(c.ledger(a).at(-1), LROW),
    { kind: 'starter', item_kind: 'chest.book', qty_delta: 2, silver_delta: 100, dept_id: null, pass_delta: 0 });
  assert.deepEqual(c.econ.starter(a), { ok: true, granted: false });
  const createdOf = (id) => Number(c.db.prepare('SELECT created FROM holders WHERE id = ?').get(id).created);
  assert.deepEqual(c.econ.welcome(a, createdOf(a)), { ok: true, granted: false });
  // The created time comes from holders.created; a caller-supplied value is ignored.
  for (const fake of [0, null, '', false, -1]) {
    assert.deepEqual(c.econ.welcome(a, fake), { ok: true, granted: false }, String(fake));
  }
  assert.deepEqual(c.econ.welcome(old), { ok: true, granted: true, silver: WELCOME_SILVER });
  assert.deepEqual(pick(c.ledger(old).at(-1), LROW),
    { kind: 'welcome', item_kind: null, qty_delta: 0, silver_delta: 100, dept_id: null, pass_delta: 0 });
  assert.deepEqual(c.econ.welcome(old, createdOf(old)), { ok: true, granted: false });

  c.econ.enrol(a, 'math-1');
  c.econ.enrol(a, 'cse-1');
  const r = c.econ.courseReward(a, 'math-1');
  assert.deepEqual(r, { ok: true, granted: true, courseId: 'math-1', boxes: COURSE_REWARD.boxes, silver: COURSE_REWARD.silver });
  assert.deepEqual(pick(c.ledger(a).at(-1), LROW),
    { kind: 'course_reward', item_kind: 'box.wear', qty_delta: 1, silver_delta: 100, dept_id: null, pass_delta: 0 });
  assert.deepEqual(c.econ.enrolled(a).map((e) => e.courseId), ['cse-1']);
  c.econ.enrol(a, 'math-1');
  assert.deepEqual(c.econ.courseReward(a, 'math-1'), { ok: true, granted: false });
  assert.deepEqual(c.econ.enrolled(a).map((e) => e.courseId), ['cse-1'], 'still removed from enrolment');
  assert.equal(c.econ.stateOf(a).silver, 200);
  // Grants work inside a YEAR-style outer transaction (the hook path).
  const b = c.acct('b');
  assert.equal(c.year.tx(() => c.econ.starterInTx(b)).granted, true);
  c.clean();
});

test('course reward: a course the merged guest was already paid for is not paid again on the account', () => {
  const c = setup({ starters: true });
  const acc = c.acct('acc');
  const g = c.guest('tok-paid');
  c.econ.enrol(g, 'nres-1');
  assert.equal(c.econ.courseReward(g, 'nres-1').granted, true);
  assert.equal(c.econ.stateOf(g).silver, COURSE_REWARD.silver);
  c.econ.enrol(acc, 'nres-1');
  // YEAR's order: retire the guest, complete its courses on the account (hook), then mergeInTx. The guest's YEAR rows
  // (its completion) are still there until YEAR deletes them after the hook: the account's completion is the merge's.
  c.db.prepare("INSERT INTO course_completions (holder, course_id, dept_id, xp, credits, at) VALUES (?, 'nres-1', 'nres', 0, 0, ?)").run(g, c.now());
  const r = c.year.tx(() => {
    c.db.prepare('UPDATE holders SET merged_into = ?, merged_at = ? WHERE id = ?').run(acc, c.now(), g);
    const paid = c.econ.courseRewardInTx(acc, 'nres-1', c.now());
    const merged = c.econ.mergeInTx(g, acc, c.now());
    return { paid, merged };
  });
  // A completion the merge brings is carried, never paid (the guest's paid reward arrives with its marker).
  assert.deepEqual(r.paid, { ok: true, granted: false, merged: true });
  assert.equal(r.merged.carried, true);
  const marks = c.ledger(acc).filter((l) => l.kind === 'course_reward');
  assert.deepEqual(marks.map((l) => pick(l, ['item_kind', 'qty_delta', 'silver_delta', 'note'])),
    [{ item_kind: null, qty_delta: 0, silver_delta: 0, note: 'nres-1' }], 'a zero-delta marker row');
  assert.equal(c.econ.stateOf(acc).silver, COURSE_REWARD.silver, 'only the guest\'s Silver, moved once');
  assert.deepEqual(c.econ.enrolled(acc), [], 'the finished course still leaves the enrolment');
  // Another course still pays on the account.
  assert.equal(c.econ.courseReward(acc, 'nres-2').granted, true);
  c.clean();
});

test('usePassInTx: false writes nothing (YEAR commits whatever a false hook wrote)', () => {
  const c = setup();
  const a = c.acct('a');
  c.give(a, 'book.math', 1);
  const before = c.econ.stateOf(a);
  const rows = c.ledger(a).length;
  assert.equal(c.year.tx(() => c.econ.usePassInTx(a, 'math')), false);
  assert.equal(c.year.tx(() => c.econ.usePassInTx(a, 'nope')), false);
  assert.deepEqual(c.econ.stateOf(a), before);
  assert.equal(c.ledger(a).length, rows);
  assert.equal(c.db.prepare('SELECT COUNT(*) AS n FROM econ_passes WHERE holder = ?').get(a).n, 0);
  c.clean();
});

test('withRequest: replay returns the stored result and does nothing twice; refusals are not stored', () => {
  const c = setup({ seed: 3 });
  const a = c.acct('a');
  c.give(a, 'chest.book', 2);
  const chest = c.items(a, 'bag')[0];
  const req = 'req-open-0001';
  const first = c.econ.withRequest(a, req, () => c.econ.openContainerInTx(a, chest.id, {}));
  assert.equal(first.ok, true);
  const after = c.econ.stateOf(a);
  const rows = c.ledger(a).length;
  const again = c.econ.withRequest(a, req, () => c.econ.openContainerInTx(a, chest.id, {}));
  assert.deepEqual(again, first);
  assert.deepEqual(c.econ.stateOf(a), after);
  assert.equal(c.ledger(a).length, rows);
  assert.ok(c.ledger(a).filter((l) => l.kind === 'chest_open').every((l) => l.req_id === req));
  // A req id is unique across holders; another holder's resend of it runs nothing and answers retired.
  const b = c.acct('b');
  c.give(b, 'chest.book', 1, { silver: 2000 });
  const bBefore = c.econ.stateOf(b);
  assert.deepEqual(c.econ.withRequest(b, req, () => c.econ.pageBuyInTx(b)), { ok: false, code: 'retired' });
  assert.deepEqual(c.econ.stateOf(b), bBefore, 'nothing ran for b');
  assert.equal(Number(c.db.prepare('SELECT holder FROM econ_requests WHERE req_id = ?').get(req).holder), a, 'the receipt stays a\'s');

  // Refusal: nothing stored, nothing written even if fn wrote before refusing; same req retried later works.
  const req2 = 'req-page-0002';
  const ref = c.econ.withRequest(a, req2, () => {
    c.econ.grantInTx(a, 'book.math', 1, { ledgerKind: 'admin', system: true });
    return c.econ.pageBuyInTx(a);
  });
  assert.deepEqual(ref, { ok: false, code: 'not_enough_silver' });
  assert.equal(c.db.prepare('SELECT COUNT(*) AS n FROM econ_requests WHERE req_id = ?').get(req2).n, 0);
  assert.equal(c.items(a).some((i) => i.kind === 'book.math'), false, 'writes before the refusal rolled back');
  c.give(a, 'chest.book', 1, { silver: 2000 });
  const ok = c.econ.withRequest(a, req2, () => c.econ.pageBuyInTx(a));
  assert.deepEqual(ok, { ok: true, pages: 2, price: 2000 });
  assert.deepEqual(c.econ.withRequest(a, req2, () => c.econ.pageBuyInTx(a)), ok);
  assert.equal(c.econ.stateOf(a).pages, 2);
  assert.deepEqual(c.econ.withRequest(a, 'bad req!', () => ({ ok: true })), { ok: false, code: 'bad_args' });

  // pruneRequests turns results older than 7 days into tombstones (spec 9): a resend is refused, nothing runs.
  c.advance(8 * 86400000);
  assert.equal(c.econ.pruneRequests(), 2);
  c.give(a, 'chest.book', 1, { silver: 6000 }); // enough for page III, which a re-run would buy
  const late = c.econ.withRequest(a, req2, () => c.econ.pageBuyInTx(a));
  assert.deepEqual(late, { ok: false, code: 'stale_req' });
  assert.equal(c.econ.stateOf(a).pages, 2);
  assert.equal(c.econ.pruneRequests(), 0, 'a tombstone is not dropped again');
  c.clean();
});

test('merge (first): bound items, bind_contents, Silver cap, pass cap overflow, re-slot, worn, enrol, requests', () => {
  const c = setup({ seed: 9, starters: true });
  const acc = c.acct('acc');
  const g = c.guest('tok-g1');
  // Account: a nearly full bag, wears a top, 3 nursing passes, 3 enrolled courses.
  const tops = wearItems().filter((w) => w.wearSlot === 'top');
  const bottoms = wearItems().filter((w) => w.wearSlot === 'bottom');
  c.give(acc, 'book.cse', 43 * 50, { silver: 50 });
  c.give(acc, tops[0].id, 1);
  c.econ.wear(acc, c.items(acc, 'bag').find((i) => i.kind === tops[0].id).id);
  c.give(acc, 'book.nursing', 3);
  const nb = c.items(acc, 'bag').find((i) => i.kind === 'book.nursing');
  for (let i = 0; i < 3; i++) c.econ.readBook(acc, nb.id, { enrolled: true, sessionsLeft: 4 });
  for (const id of ['cse-1', 'math-1', 'english-1']) c.econ.enrol(acc, id);
  assert.equal(c.items(acc, 'bag').length, 43);
  // Guest: 1,500 Silver, chests, books, a worn top and a worn bottom, 3 nursing passes + 2 math passes, 3 courses.
  c.give(g, 'chest.book', 3, { silver: 1500 });
  c.give(g, 'box.wear', 1);
  c.give(g, 'book.nursing', 5);
  c.give(g, 'book.math', 2);
  c.give(g, tops[1].id, 1);
  c.give(g, bottoms[0].id, 1);
  c.econ.wear(g, c.items(g, 'bag').find((i) => i.kind === tops[1].id).id);
  c.econ.wear(g, c.items(g, 'bag').find((i) => i.kind === bottoms[0].id).id);
  const gb = c.items(g, 'bag').find((i) => i.kind === 'book.nursing');
  for (let i = 0; i < 3; i++) c.econ.readBook(g, gb.id, { enrolled: true, sessionsLeft: 4 });
  const gm = c.items(g, 'bag').find((i) => i.kind === 'book.math');
  for (let i = 0; i < 2; i++) c.econ.readBook(g, gm.id, { enrolled: true, sessionsLeft: 4 });
  for (const id of ['nres-1', 'econ-1', 'math-1']) {
    c.econ.enrol(g, id);
    c.advance(1000);
  }
  c.econ.fillTasks(g, c.now());
  assert.equal(c.econ.openTasks(g).length, 3);
  // Requests: one 11 min old, one 5 min old (both copied).
  c.econ.withRequest(g, 'old-request-1', () => c.econ.sortInTx(g));
  c.advance(6 * 60000);
  c.econ.withRequest(g, 'new-request-1', () => c.econ.sortInTx(g));
  c.advance(5 * 60000);
  c.clean();

  const r = c.retire(g, acc);
  assert.equal(r.ok, true);
  assert.equal(r.carried, true);
  assert.equal(r.silver, MERGE_SILVER_CAP);
  assert.equal(r.silverDropped, 500);
  assert.deepEqual(r.passes, { math: 2, nursing: 1 });

  // Guest sums are exactly 0 and the guest holds nothing.
  const gs = c.econ.stateOf(g);
  assert.equal(gs.silver, 0);
  assert.deepEqual(gs.items, []);
  assert.deepEqual(gs.passes, {});
  assert.deepEqual(gs.enrol, []);
  assert.deepEqual(c.econ.openTasks(g), [], 'the guest\'s open tasks are not merged');
  // The account's enrolment (its own and the guest's) gives it its open tasks inside the merge.
  assert.equal(c.econ.openTasks(acc).length, 3);
  const gl = c.ledger(g);
  const sum = (rows, k) => rows.reduce((s, x) => s + x[k], 0);
  assert.equal(sum(gl, 'silver_delta'), 0);
  assert.equal(sum(gl, 'qty_delta'), 0);
  assert.equal(sum(gl, 'pass_delta'), 0);
  assert.ok(gl.filter((l) => l.kind === 'merge_out').every((l) => l.counterparty === acc));

  // Account side.
  const st = c.econ.stateOf(acc);
  assert.equal(st.silver, 50 + MERGE_SILVER_CAP);
  assert.deepEqual(st.passes, { math: 2, nursing: 4 });
  const al = c.ledger(acc);
  const cap = al.find((l) => l.kind === 'merge_cap');
  assert.deepEqual(pick(cap, ['silver_delta', 'note']), { silver_delta: 0, note: 'dropped 500' });
  const mergeIn = al.filter((l) => l.kind === 'merge_in');
  assert.equal(mergeIn.find((l) => l.item_kind === 'book.nursing').qty_delta, 2 + 2, 'two left + overflow of two passes');
  assert.equal(mergeIn.find((l) => l.dept_id === 'nursing').pass_delta, 1);
  // Every arrived item is bound; chests and boxes bind their contents.
  const arrived = st.items.filter((i) => i.bound);
  assert.ok(arrived.length > 0);
  for (const i of st.items.filter((x) => x.kind === 'chest.book' || x.kind === 'box.wear')) {
    assert.equal(i.bound, true);
    assert.equal(i.bindContents, true);
  }
  assert.ok(st.items.filter((i) => !i.bound).every((i) => i.kind === 'book.cse' || i.kind === tops[0].id));
  // Account kept its own top; the guest's top went to bag/pending; the guest's bottom is worn on the account.
  const worn = st.items.filter((i) => i.place === 'worn');
  assert.deepEqual(worn.map((i) => [i.wearSlot, i.kind, i.bound]).sort(), [['bottom', bottoms[0].id, true], ['top', tops[0].id, false]]);
  assert.ok(st.items.some((i) => i.kind === tops[1].id && i.place !== 'worn'));
  // Re-slot: 2 free slots filled, the rest pending (system grants ignore the soft cap).
  assert.equal(st.items.filter((i) => i.place === 'bag').length, 45);
  assert.ok(st.items.some((i) => i.place === 'pending'));
  // Enrolment: account's 3 first, then one more of the guest's (math-1 already there).
  assert.deepEqual(st.enrol.map((e) => e.courseId).sort(), ['cse-1', 'english-1', 'math-1', 'nres-1']);
  // Every request id of the guest was copied: both are inside REQUEST_TTL_MS, so both keep their results.
  const copied = c.db.prepare('SELECT req_id, result FROM econ_requests WHERE holder = ? ORDER BY req_id').all(acc);
  assert.deepEqual(copied.map((x) => x.req_id), ['new-request-1', 'old-request-1']);
  assert.ok(copied.every((x) => x.result !== ''));
  assert.ok(c.db.prepare('SELECT guest_merged_at FROM econ_wallet WHERE holder = ?').get(acc).guest_merged_at);
  c.clean();

  // Opening a merged chest gives bound books.
  c.econ.destroy(acc, c.items(acc, 'bag').find((i) => i.kind === 'book.cse').id, 50);
  const mc = c.items(acc).find((i) => i.kind === 'chest.book');
  if (mc.place === 'pending') c.econ.claimPending(acc, mc.id);
  const opened = c.econ.openContainer(acc, mc.id, {});
  assert.equal(opened.ok, true);
  assert.equal(opened.bound, true);
  c.clean();
});

test('merge (later): a second guest into the same account drops everything; empty guests change nothing', () => {
  const c = setup({ starters: true });
  const acc = c.acct('acc');
  const g1 = c.guest('tok-1');
  const g2 = c.guest('tok-2');
  const g3 = c.guest('tok-3', null); // undeclared: no fixture starter marker (F2: a marker decides the carry)
  c.give(g1, 'chest.book', 1, { silver: 10 });
  c.give(g2, 'chest.book', 2, { silver: 70 });
  c.give(g2, 'book.math', 1);
  c.econ.readBook(g2, c.items(g2, 'bag').find((i) => i.kind === 'book.math').id, { enrolled: true, sessionsLeft: 2 });
  const g2req = c.econ.withRequest(g2, 'g2-sort-req1', () => c.econ.sortInTx(g2));
  assert.equal(g2req.ok, true);
  assert.deepEqual(c.retire(g3, acc), { ok: true, carried: false, dropped: false }, 'an empty guest does not use the one merge');
  assert.equal(c.retire(g1, acc).carried, true);
  const before = c.econ.stateOf(acc);
  const r = c.retire(g2, acc);
  assert.deepEqual(r, { ok: true, carried: false, dropped: true });
  const after = c.econ.stateOf(acc);
  assert.deepEqual({ ...after, rev: 0 }, { ...before, rev: 0 }, 'nothing arrives');
  const drops = c.ledger(g2).filter((l) => l.kind === 'merge_drop');
  assert.deepEqual(drops.map((l) => [l.item_kind, l.qty_delta, l.silver_delta, l.dept_id, l.pass_delta]), [
    ['chest.book', -2, 0, null, 0],
    [null, 0, -70, null, 0],
    [null, 0, 0, 'math', -1],
  ]);
  assert.equal(c.ledger(acc).filter((l) => l.counterparty === g2).length, 0);
  assert.equal(c.econ.stateOf(g2).silver, 0);
  // A dropped merge still copies the guest's recent requests: a resend on the account replays, never runs.
  let ran = false;
  assert.deepEqual(c.econ.withRequest(acc, 'g2-sort-req1', () => { ran = true; return c.econ.sortInTx(acc); }), g2req);
  assert.equal(ran, false);
  assert.deepEqual(c.econ.withRequest(g2, 'g2-other-req', () => c.econ.sortInTx(g2)), { ok: false, code: 'retired' });
  // Retired guests cannot act any more.
  assert.deepEqual(c.econ.grant(g2, 'book.math', 1, { ledgerKind: 'admin', system: true }), { ok: false, code: 'retired' });
  c.clean();
});

function listRaw(c, holder, itemId, qty, unit) {
  return c.year.tx(() => {
    const db = c.db;
    const row = db.prepare('SELECT * FROM econ_items WHERE id = ?').get(itemId);
    const fee = Math.max(1, Math.ceil((qty * unit) / 100));
    const t = c.now();
    const id = Number(db.prepare(`INSERT INTO econ_listings (seller, seller_name, kind, qty_start, qty_left, unit_price, fee,
      created, expires, state) VALUES (?, 'Seller', ?, ?, ?, ?, ?, ?, ?, 'open')`)
      .run(holder, row.kind, qty, qty, unit, fee, t, t + 72 * 3600000).lastInsertRowid);
    if (qty === Number(row.qty)) {
      db.prepare("UPDATE econ_items SET place = 'listed', slot = NULL, listing = ? WHERE id = ?").run(id, itemId);
    } else {
      db.prepare('UPDATE econ_items SET qty = qty - ? WHERE id = ?').run(qty, itemId);
      db.prepare(`INSERT INTO econ_items (holder, kind, qty, bound, bind_contents, place, slot, listing, created, origin)
        VALUES (?, ?, ?, 0, 0, 'listed', NULL, ?, ?, ?)`).run(holder, row.kind, qty, id, t, row.origin);
    }
    const ins = db.prepare(`INSERT INTO econ_ledger (holder, at, kind, item_kind, qty_delta, silver_delta, listing)
      VALUES (?, ?, ?, ?, 0, ?, ?)`);
    ins.run(holder, t, 'list', row.kind, 0, id);
    ins.run(holder, t, 'list_fee', null, -fee, id);
    db.prepare('UPDATE econ_wallet SET silver = silver - ? WHERE holder = ?').run(fee, holder);
    return id;
  });
}

test('invariants: listed rows match open listings; tampering is reported', () => {
  const c = setup();
  const a = c.acct('a');
  c.give(a, 'book.math', 10, { silver: 100 });
  const book = c.items(a, 'bag')[0];
  const lid = listRaw(c, a, book.id, 4, 20);
  c.clean();
  assert.equal(c.items(a, 'listed')[0].qty, 4);
  // Sort and move never touch listed rows.
  c.econ.sort(a);
  c.clean();
  c.db.prepare('UPDATE econ_listings SET qty_left = 3 WHERE id = ?').run(lid);
  assert.deepEqual(c.econ.checkInvariants().map((p) => p.type), ['listed_row', 'trade']); // the market: qty_left also breaks the per-listing trade identity
  c.db.prepare('UPDATE econ_listings SET qty_left = 4 WHERE id = ?').run(lid);
  c.db.prepare('UPDATE econ_wallet SET silver = silver + 1 WHERE holder = ?').run(a);
  c.db.prepare('UPDATE econ_items SET qty = qty + 1 WHERE id = ?').run(book.id);
  c.db.prepare("INSERT INTO econ_passes (holder, dept_id, n) VALUES (?, 'cse', 2)").run(a);
  const types = c.econ.checkInvariants().map((p) => p.type).sort();
  assert.deepEqual(types, ['items', 'passes', 'silver']);
  // A pass row that exists but disagrees with the ledger.
  const d = c.acct('d');
  c.give(d, 'book.math', 1);
  c.econ.readBook(d, c.items(d, 'bag')[0].id, { enrolled: true, sessionsLeft: 4 });
  const upd = c.db.prepare("UPDATE econ_passes SET n = 2 WHERE holder = ? AND dept_id = 'math'").run(d);
  assert.equal(Number(upd.changes), 1);
  assert.ok(c.econ.checkInvariants().some((p) => p.type === 'passes' && p.holder === d && p.passes === 2 && p.ledger === 1));
  // Ledger rows with a delta but no kind/department are reported.
  c.db.prepare("INSERT INTO econ_ledger (holder, at, kind, qty_delta) VALUES (?, 0, 'admin', 3)").run(d);
  c.db.prepare("INSERT INTO econ_ledger (holder, at, kind, pass_delta) VALUES (?, 0, 'admin', 1)").run(d);
  assert.equal(c.econ.checkInvariants().filter((p) => p.type === 'ledger_row' && p.holder === d).length, 2);
});

test('forget: deletes items (listed too), passes, enrol, tasks, wallet, requests, ip and ledger; triggers guard the ledger', () => {
  const c = setup();
  const a = c.acct('a');
  const b = c.acct('b');
  c.give(a, 'book.math', 10, { silver: 300 });
  c.give(b, 'book.cse', 1, { silver: 5 });
  c.econ.readBook(a, c.items(a, 'bag')[0].id, { enrolled: true, sessionsLeft: 4 });
  c.econ.enrol(a, 'math-1');
  c.econ.fillTasks(a, c.now());
  assert.equal(c.econ.openTasks(a).length, 3);
  c.econ.withRequest(a, 'forget-req-1', () => c.econ.sortInTx(a));
  assert.equal(c.econ.logIp(a, '2026-12-05', 'h1'), true);
  assert.equal(c.econ.logIp(a, '2026-12-05', 'h1'), false);
  const lid = listRaw(c, a, c.items(a, 'bag')[0].id, 9, 15);
  c.clean();

  // Append-only outside the forget window.
  assert.throws(() => c.db.prepare('UPDATE econ_ledger SET silver_delta = 0 WHERE holder = ?').run(a), /append-only/);
  assert.throws(() => c.db.prepare('DELETE FROM econ_ledger WHERE holder = ?').run(a), /append-only/);
  c.db.prepare("DELETE FROM econ_meta WHERE k = 'forget_open'").run();
  assert.throws(() => c.db.prepare('DELETE FROM econ_ledger WHERE holder = ?').run(a), /append-only/, 'a missing row blocks too');
  c.db.prepare("INSERT INTO econ_meta (k, v) VALUES ('forget_open', '0')").run();

  const r = c.econ.forget(a);
  assert.equal(r.ok, true);
  assert.equal(r.listingsRemoved, 1);
  assert.equal(c.econ.meta('forget_open'), '0');
  for (const t of ['econ_items', 'econ_passes', 'econ_enrol', 'econ_tasks', 'econ_wallet', 'econ_requests', 'econ_ip', 'econ_ledger']) {
    assert.equal(Number(c.db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE holder = ?`).get(a).n), 0, t);
  }
  assert.deepEqual({ ...c.db.prepare('SELECT state, seller_name FROM econ_listings WHERE id = ?').get(lid) },
    { state: 'removed', seller_name: '' });
  assert.equal(c.econ.stateOf(b).silver, 5, 'other holders untouched');
  assert.throws(() => c.db.prepare('DELETE FROM econ_ledger WHERE holder = ?').run(b), /append-only/);
  assert.throws(() => c.db.prepare('UPDATE econ_ledger SET note = ? WHERE holder = ?').run('x', b), /append-only/);
  c.clean();
  // A failing outer transaction rolls back the forget window too.
  assert.throws(() => c.year.tx(() => { c.econ.forgetInTx(b); throw new Error('boom'); }), /boom/);
  assert.equal(c.econ.meta('forget_open'), '0');
  assert.equal(c.econ.stateOf(b).silver, 5);
});

test('ip log prune keeps 30 days', () => {
  const c = setup();
  const a = c.acct('a');
  c.econ.logIp(a, '2026-10-01', 'x');
  c.econ.logIp(a, '2026-11-20', 'y');
  c.econ.logIp(a, '2026-12-05', 'z');
  assert.equal(c.econ.pruneIp(), 1);
  assert.deepEqual(c.db.prepare('SELECT ip_hash FROM econ_ip ORDER BY day_key').all().map((r) => r.ip_hash), ['y', 'z']);
});

test('retired or unknown holders are refused', () => {
  const c = setup();
  assert.deepEqual(c.econ.grant(999, 'book.math', 1, { ledgerKind: 'admin' }), { ok: false, code: 'retired' });
  assert.equal(c.econ.usePass(999, 'math'), false);
  const a = c.acct('a');
  assert.deepEqual(c.econ.grant(a, 'book.nope', 1, { ledgerKind: 'admin' }), { ok: false, code: 'bad_args' });
  assert.deepEqual(c.econ.grant(a, 'book.math', 1, { ledgerKind: 'gift' }), { ok: false, code: 'bad_args' });
  assert.deepEqual(c.econ.grant(a, 'book.math', 0, { ledgerKind: 'admin' }), { ok: false, code: 'bad_args' });
  c.clean();
});


// ---- merges, pages and requests ----

const ECON_TABLES = ['econ_wallet', 'econ_items', 'econ_passes', 'econ_enrol', 'econ_grandfather', 'econ_tasks', 'econ_listings',
  'econ_ledger', 'econ_ip', 'econ_requests', 'econ_meta'];
const HOLDER_TABLES = ['econ_wallet', 'econ_items', 'econ_passes', 'econ_enrol', 'econ_grandfather', 'econ_tasks', 'econ_ledger', 'econ_ip',
  'econ_requests'];
const dumpAll = (db) => JSON.stringify(ECON_TABLES.map((t) => db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all()));
const completeCourse = (c, h, id) => c.db.prepare(`INSERT INTO course_completions (holder, course_id, dept_id, xp, credits, at)
  VALUES (?, ?, ?, 0, 3, ?)`).run(h, id, id.replace(/-\d+$/, ''), c.now());

test('validation sweep: malformed arguments refuse with bad_args, never throw, never write', () => {
  const c = setup();
  const a = c.acct('a');
  const g = c.guest('tok-sweep');
  assert.ok(a < 3 && g < 4 && !c.db.prepare('SELECT 1 FROM holders WHERE id = 4').get());
  c.give(a, 'book.math', 5, { silver: 50 });
  const book = c.items(a, 'bag')[0].id;
  c.give(a, 'chest.book', 1);
  const chest = c.items(a, 'bag').find((i) => i.kind === 'chest.book').id;
  const day = '2026-12-05';
  withTasks(c, a, ['math-1']);
  c.econ.unenrol(a, 'math-1');
  const BAD = [undefined, {}, '0', NaN, -1, 3, null];
  const TYPE_BAD = new Set([undefined, null]);
  const isTypeBad = (v) => TYPE_BAD.has(v) || Number.isNaN(v) || (typeof v === 'object' && v !== null);
  const HOLDER = 4; // no such holder: an integer id that does not resolve
  const ops = {
    grant: [(...x) => c.econ.grant(...x), [a, 'book.math', 1, { ledgerKind: 'admin', system: true }], [0, 1, 2, 3]],
    openContainer: [(...x) => c.econ.openContainer(...x), [a, book, {}], [0, 1]],
    readBook: [(...x) => c.econ.readBook(...x), [a, book, { enrolled: true, sessionsLeft: 4 }], [0, 1]],
    usePass: [(...x) => c.econ.usePass(...x), [a, 'math'], [0, 1]],
    wear: [(...x) => c.econ.wear(...x), [a, book], [0, 1]],
    unwear: [(...x) => c.econ.unwear(...x), [a, 'top'], [0, 1]],
    move: [(...x) => c.econ.move(...x), [a, book, 7, 2], [0, 1, 2, 3]],
    sort: [(...x) => c.econ.sort(...x), [a], [0]],
    destroy: [(...x) => c.econ.destroy(...x), [a, book, 1], [0, 1, 2]],
    claimPending: [(...x) => c.econ.claimPending(...x), [a, book], [0, 1]],
    counterSell: [(...x) => c.econ.counterSell(...x), [a, 'book.math', 1, day], [0, 1, 2, 3]],
    storeBuy: [(...x) => c.econ.storeBuy(...x), [a, storeRack('2026-11-30')[0].id, '2026-11-30'], [0, 1, 2]],
    pageBuy: [(...x) => c.econ.pageBuy(...x), [a], [0]],
    enrol: [(...x) => c.econ.enrol(...x), [a, 'math-1'], [0, 1]],
    unenrol: [(...x) => c.econ.unenrol(...x), [a, 'math-1'], [0, 1]],
    fillTasks: [(...x) => c.econ.fillTasks(...x), [a, c.now()], [0, 1]],
    markArrived: [(...x) => c.econ.markArrived(...x), [a, 1, c.now()], [0, 1, 2]],
    clearArrived: [(...x) => c.econ.clearArrived(...x), [a, 1], [0, 1]],
    claimTask: [(...x) => c.econ.claimTask(...x), [a, 1, c.now()], [0, 1, 2]],
    sessionChest: [(...x) => c.econ.sessionChest(...x), [a, 'math-1', c.now()], [0, 1, 2]],
    starter: [(...x) => c.econ.starter(...x), [a], [0]],
    welcome: [(...x) => c.econ.welcome(...x), [a], [0]],
    courseReward: [(...x) => c.econ.courseReward(...x), [a, 'math-1'], [0, 1]],
    merge: [(...x) => c.econ.merge(...x), [g, a, c.now()], [0, 1]],
    forget: [(...x) => c.econ.forget(...x), [a], [0]],
    ensureWallet: [(...x) => c.econ.ensureWallet(...x), [a], [0]],
    withRequest: [(...x) => c.econ.withRequest(...x), [a, 'sweep-req-01', () => c.econ.sortInTx(a)], [0, 1, 2]],
    grandfatherPass: [(...x) => c.econ.grandfatherPass(...x), [[]], [0]],
    mergeAt: [(...x) => c.econ.merge(...x), [g, a, c.now()], [2]],
    openNeed: [(h, id, need) => c.econ.openContainer(h, id, { need }), [a, chest, null], [2]],
    openPity: [(h, id, pity) => c.econ.openContainer(h, id, { pity }), [a, chest, null], [2]],
  };
  // Values that are legal for a given argument are not "bad" there.
  const legal = {
    'move:3': [3], 'destroy:2': [3], 'counterSell:2': [3], 'grant:2': [3], 'move:2': [3], 'markArrived:2': [3],
    'markArrived:1': [3], 'clearArrived:1': [3], 'fillTasks:1': [undefined, 3], 'sessionChest:2': [undefined, 3],
    'mergeAt:2': [undefined, 3], // at defaults to now(); 3 is a valid time
    'openNeed:2': [undefined, null, BAD[1]], 'openPity:2': [undefined, null, BAD[1]], // no or empty weights are legal
    'forget:0': [3], // forget does not need the holders row (YEAR may delete it first); it deletes nothing
  };
  let checked = 0;
  for (const [name, [fn, base, argIdx]] of Object.entries(ops)) {
    for (const i of argIdx) {
      for (const v of BAD) {
        if ((legal[`${name}:${i}`] || []).includes(v)) continue;
        if (name === 'move' && i === 3 && v === undefined) continue; // qty omitted = whole stack
        const args = base.slice();
        args[i] = i === 0 && v === 3 ? HOLDER : v;
        const before = dumpAll(c.db);
        let r;
        assert.doesNotThrow(() => { r = fn(...args); }, `${name} arg ${i} = ${String(v)}`);
        const label = `${name} arg ${i} = ${typeof v === 'object' ? JSON.stringify(v) : String(v)} -> ${JSON.stringify(r)}`;
        if (name === 'usePass') assert.equal(r, false, label);
        else {
          assert.equal(r && r.ok, false, label);
          if (isTypeBad(v) || (v === -1 && i === 0)) assert.equal(r.code, 'bad_args', label);
        }
        assert.equal(dumpAll(c.db), before, `no rows: ${label}`);
        checked++;
      }
    }
  }
  assert.ok(checked > 280, String(checked));
  // Weights for need/pity: plain objects of department -> non-negative integer only.
  for (const w of [{}, [], [1], { nope: 1 }, { math: -1 }, { math: 1.5 }, { math: '2' }, { math: NaN }, { math: 2 ** 60 },
    Object.create(null), new Map([['math', 1]]), 'abc', 5]) {
    for (const field of ['need', 'pity']) {
      const before = dumpAll(c.db);
      const cid = c.items(a, 'bag').find((i) => i.kind === 'chest.book').id;
      const r = c.econ.openContainer(a, cid, { [field]: w });
      const okShape = w && typeof w === 'object' && !Array.isArray(w) && Object.getPrototypeOf(w) === Object.prototype
        && Object.keys(w).length === 0;
      if (okShape) { assert.equal(r.ok, true, `${field} ${JSON.stringify(w)}`); c.give(a, 'chest.book', 1); continue; }
      assert.deepEqual(r, { ok: false, code: 'bad_args' }, `${field} ${Object.prototype.toString.call(w)}`);
      assert.equal(dumpAll(c.db), before);
    }
  }
  // merge at: a bigint or another non-finite / non-number time is refused.
  for (const at of [10n, Infinity, -Infinity, '1700000000000', new Date()]) {
    const b = dumpAll(c.db);
    assert.deepEqual(c.econ.merge(g, a, at), { ok: false, code: 'bad_args' }, String(at));
    assert.equal(dumpAll(c.db), b);
  }
  // A guest marked merged into another account is refused.
  const other = c.acct('sweep-other');
  const gx = c.guest('tok-sweep-x');
  c.give(gx, 'book.cse', 1);
  c.db.prepare('UPDATE holders SET merged_into = ? WHERE id = ?').run(other, gx);
  const beforeX = dumpAll(c.db);
  assert.deepEqual(c.econ.merge(gx, a, c.now()), { ok: false, code: 'bad_args' });
  assert.equal(dumpAll(c.db), beforeX);
  c.econ.merge(gx, other, c.now());
  // isPosInt is a safe integer; gate_on_at was never written by the refused grandfather passes.
  assert.deepEqual(c.econ.grant(2 ** 60, 'book.math', 1, { ledgerKind: 'admin' }), { ok: false, code: 'bad_args' });
  assert.equal(c.econ.meta('gate_on_at'), null);
  // pruneIp clamps absurd ages instead of computing a NaN cutoff.
  c.econ.logIp(a, '2026-12-01', 'h-sweep');
  assert.equal(c.econ.pruneIp(1e15), 0);
  assert.equal(c.econ.pruneIp(Infinity), 0);
  c.clean();
});

test('dwell check fails closed: no arrival or a non-number arrival time never claims', () => {
  const c = setup();
  const a = c.acct('a');
  const open = withTasks(c, a, ['cse-1']);
  for (const at of [c.now(), Number.MAX_SAFE_INTEGER, Infinity]) {
    const r = c.econ.claimTask(a, open[0].seq, at);
    assert.equal(r.ok, false);
    assert.ok(r.code === 'too_soon_at_place' || r.code === 'bad_args', JSON.stringify(r));
  }
  assert.deepEqual(c.econ.openTasks(a), open);
  c.clean();
});

test('merge enrolment: only courses the account could have enrolled in directly', () => {
  const c = setup();
  // YEAR order: both enrolled in nres-1; nres-1 completes on the account during the merge.
  const acc = c.acct('acc');
  const g = c.guest('tok-e1');
  c.econ.enrol(acc, 'nres-1');
  c.econ.enrol(g, 'nres-1');
  c.give(g, 'chest.book', 1);
  const r = c.year.tx(() => {
    c.db.prepare('UPDATE holders SET merged_into = ?, merged_at = ? WHERE id = ?').run(acc, c.now(), g);
    completeCourse(c, acc, 'nres-1');
    c.econ.courseRewardInTx(acc, 'nres-1', c.now());
    return c.econ.mergeInTx(g, acc, c.now());
  });
  assert.equal(r.carried, true);
  assert.deepEqual(c.econ.enrolled(acc), [], 'a course the account completed is not re-enrolled');

  // math-2 needs math-1 finished by the account.
  const acc2 = c.acct('acc2');
  const g2 = c.guest('tok-e2');
  completeCourse(c, g2, 'math-1');
  assert.equal(c.econ.enrol(g2, 'math-2').ok, true);
  assert.equal(c.econ.enrol(g2, 'english-1').ok, true);
  // Enrolments never decide the carry: g2 holds only them, so its merge is empty, and they still move.
  assert.equal(c.retire(g2, acc2).carried, false);
  assert.deepEqual(c.econ.enrolled(acc2).map((e) => e.courseId), ['english-1']);

  // Account finished math-1: the guest's math-1 is skipped (done), math-2 comes over.
  const acc3 = c.acct('acc3');
  const g3 = c.guest('tok-e3');
  completeCourse(c, acc3, 'math-1');
  assert.equal(c.econ.enrol(g3, 'math-1').ok, true);
  c.retire(g3, acc3);
  assert.deepEqual(c.econ.enrolled(acc3), []);
  const acc3b = c.acct('acc3b');
  const g3b = c.guest('tok-e3b');
  completeCourse(c, acc3b, 'math-1');
  completeCourse(c, g3b, 'math-1');
  assert.equal(c.econ.enrol(g3b, 'math-2').ok, true);
  c.retire(g3b, acc3b);
  assert.deepEqual(c.econ.enrolled(acc3b).map((e) => e.courseId), ['math-2']);

  // One enrolled course per department.
  const acc4 = c.acct('acc4');
  const g4 = c.guest('tok-e4');
  completeCourse(c, acc4, 'english-1');
  // A legacy row the store would not make today (as the one-time grandfather pass can leave).
  c.db.prepare('INSERT INTO econ_enrol (holder, course_id, at) VALUES (?, ?, ?)').run(acc4, 'english-3', c.now()); grand(c, acc4, 'english-3');
  completeCourse(c, g4, 'english-1');
  assert.equal(c.econ.enrol(g4, 'english-2').ok, true);
  assert.equal(c.econ.enrol(g4, 'nres-1').ok, true);
  c.retire(g4, acc4);
  assert.deepEqual(c.econ.enrolled(acc4).map((e) => e.courseId).sort(), ['english-3', 'nres-1']);
  c.clean();
});

test('open: only bind_contents binds the drops, not the container\'s own bound flag', () => {
  const c = setup({ seed: 11 });
  const cases = [
    { kind: 'chest.book', bound: true, bindContents: false, expect: false },
    { kind: 'chest.book', bound: false, bindContents: true, expect: true },
    { kind: 'box.wear', bound: true, bindContents: false, expect: false },
    { kind: 'box.wear', bound: false, bindContents: true, expect: true },
  ];
  for (const [i, k] of cases.entries()) {
    const h = c.acct(`mix-${i}`);
    c.give(h, k.kind, 1, { bound: k.bound, bindContents: k.bindContents });
    const chest = c.items(h, 'bag')[0];
    assert.deepEqual([chest.bound, chest.bindContents], [k.bound, k.bindContents]);
    const r = c.econ.openContainer(h, chest.id, {});
    assert.equal(r.ok, true);
    assert.equal(r.bound, k.expect);
    const items = c.items(h);
    assert.ok(items.length > 0);
    assert.ok(items.every((it) => it.bound === k.expect), JSON.stringify(items));
  }
  c.clean();
});

test('merge of a guest whose only asset is page II (6.1): the page carries; requests copied, open tasks deleted, a resent page buy is not charged twice', () => {
  const c = setup({ starters: true });
  const acc = c.acct('acc');
  const g = c.guest('tok-pb');
  c.give(g, 'chest.book', 1, { silver: PAGE_PRICES[1] });
  c.econ.destroy(g, c.items(g, 'bag')[0].id, 1);
  const req = 'page-buy-req1';
  const r1 = c.econ.withRequest(g, req, () => c.econ.pageBuyInTx(g));
  assert.deepEqual(r1, { ok: true, pages: 2, price: PAGE_PRICES[1] });
  c.db.prepare('INSERT INTO econ_tasks (holder, seq, def_id, dept_id, place, created) VALUES (?, 1, ?, ?, ?, ?)')
    .run(g, 'math:0', 'math', 'Ansari Business Building', c.now());
  c.give(acc, 'chest.book', 1, { silver: 5000 });
  c.advance(60000);
  assert.deepEqual(c.retire(g, acc), {
    ok: true, carried: true, dropped: false, silver: 0, silverDropped: 0, passes: {}, items: {},
    pages: 2, pageRefund: 0, pageRefundDropped: 0,
  });
  assert.equal(c.db.prepare('SELECT guest_merged_at FROM econ_wallet WHERE holder = ?').get(acc).guest_merged_at, c.now());
  assert.deepEqual(c.econ.openTasks(g), [], 'the guest\'s open tasks are not merged');
  const r2 = c.econ.withRequest(acc, req, () => c.econ.pageBuyInTx(acc));
  assert.deepEqual(r2, r1);
  const st = c.econ.stateOf(acc);
  assert.equal(st.silver, 5000, 'the resent page buy is not charged');
  assert.equal(st.pages, 2, 'the guest\'s paid page II arrived');
  assert.equal(c.econ.stateOf(g).pages, 1, 'nothing stranded on the retired guest');
  assert.deepEqual(c.ledger(g).filter((l) => l.note === 'pages 2').map((l) => [l.kind, l.silver_delta, l.counterparty]), [['merge_out', 0, acc]]);
  assert.deepEqual(c.ledger(acc).filter((l) => l.note === 'pages 2').map((l) => [l.kind, l.silver_delta, l.counterparty]), [['merge_in', 0, g]]);
  c.clean();
});

test('MAX_SILVER: grant, welcome and merge clamp; counter sell refuses silver_cap', () => {
  const c = setup({ econDelayMs: 1000, starters: true });
  const a = c.acct('a');
  c.give(a, 'chest.book', 1, { silver: MAX_SILVER - 10 });
  const g1 = c.econ.grant(a, 'book.econ', 10, { ledgerKind: 'admin', system: true, silver: 100 });
  assert.equal(g1.silver, 10);
  assert.equal(c.econ.stateOf(a).silver, MAX_SILVER);
  c.econ.destroy(a, c.items(a, 'bag').find((i) => i.kind === 'chest.book').id, 1);
  const before = dumpAll(c.db);
  assert.deepEqual(c.econ.counterSell(a, 'book.econ', 2, '2026-12-05'), { ok: false, code: 'silver_cap' });
  assert.equal(dumpAll(c.db), before);

  const old = Number(c.pre.account.id);
  c.give(old, 'chest.book', 1, { silver: MAX_SILVER - 30 });
  assert.deepEqual(c.econ.welcome(old), { ok: true, granted: true, silver: 30 });
  assert.equal(c.econ.stateOf(old).silver, MAX_SILVER);

  const acc = c.acct('acc');
  const g = c.guest('tok-max');
  c.give(acc, 'chest.book', 1, { silver: MAX_SILVER - 40 });
  c.give(g, 'chest.book', 1, { silver: 500 });
  const m = c.retire(g, acc);
  assert.equal(m.silver, 40);
  assert.equal(m.silverDropped, 460);
  assert.equal(c.econ.stateOf(acc).silver, MAX_SILVER);
  assert.equal(c.ledger(acc).find((l) => l.kind === 'merge_cap').note, 'dropped 460');
  c.clean();
});

test('forget an account with its merged guests leaves no rows for any of their ids', () => {
  const c = setup();
  const acc = c.acct('acc');
  const g1 = c.guest('tok-f1');
  const g2 = c.guest('tok-f2');
  const other = c.acct('other');
  c.give(other, 'book.cse', 2, { silver: 9 });
  c.give(g1, 'chest.book', 2, { silver: 40 });
  c.give(g2, 'book.math', 3, { silver: 7 });
  c.econ.withRequest(g1, 'f1-request-1', () => c.econ.sortInTx(g1));
  assert.equal(c.retire(g1, acc).carried, true);
  assert.equal(c.retire(g2, acc).dropped, true);
  c.give(acc, 'book.nres', 6, { silver: 100 });
  c.econ.enrol(acc, 'nres-1');
  c.econ.fillTasks(acc, c.now());
  c.econ.logIp(acc, '2026-12-05', 'hash-a');
  c.econ.logIp(g1, '2026-12-04', 'hash-g');
  listRaw(c, acc, c.items(acc, 'bag').find((i) => i.kind === 'book.nres').id, 2, 30);
  c.clean();
  c.year.tx(() => {
    for (const h of [g1, g2, acc]) assert.equal(c.econ.forgetInTx(h).ok, true);
  });
  for (const h of [acc, g1, g2]) {
    for (const t of HOLDER_TABLES) {
      assert.equal(Number(c.db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE holder = ?`).get(h).n), 0, `${t} ${h}`);
    }
    assert.equal(Number(c.db.prepare("SELECT COUNT(*) AS n FROM econ_listings WHERE seller = ? AND (state = 'open' OR seller_name != '')").get(h).n), 0);
  }
  assert.equal(c.econ.stateOf(other).silver, 9);
  assert.equal(c.econ.meta('forget_open'), '0');
  c.clean();
});

test('a throw inside forgetInTx caught by the outer transaction: forget_open back to 0, nothing deleted', () => {
  const c = setup();
  const a = c.acct('a');
  c.give(a, 'book.math', 4, { silver: 60 });
  c.econ.logIp(a, '2026-12-05', 'h');
  c.db.exec("CREATE TEMP TRIGGER econ_test_boom BEFORE DELETE ON econ_wallet BEGIN SELECT RAISE(ABORT, 'boom'); END");
  const before = dumpAll(c.db);
  c.year.tx(() => {
    assert.throws(() => c.econ.forgetInTx(a), /boom/);
  });
  assert.equal(c.econ.meta('forget_open'), '0');
  assert.equal(dumpAll(c.db), before);
  assert.throws(() => c.db.prepare('DELETE FROM econ_ledger WHERE holder = ?').run(a), /append-only/);
  c.db.exec('DROP TRIGGER temp.econ_test_boom');
  assert.equal(c.econ.forget(a).ok, true);
  assert.equal(c.ledger(a).length, 0);
  c.clean();
});

test('ensureWallet refuses unknown and retired holders; starter skips when a merged guest got one', () => {
  const c = setup();
  const a = c.acct('a');
  assert.deepEqual(c.econ.ensureWallet(999), { ok: false, code: 'retired' });
  assert.deepEqual(c.econ.ensureWallet('1'), { ok: false, code: 'bad_args' });
  const w = c.econ.ensureWallet(a);
  assert.equal(w.ok, true);
  assert.equal(w.state.silver, 0);
  const g = c.guest('tok-st');
  assert.equal(c.econ.starter(g).granted, true);
  assert.equal(c.retire(g, a).carried, true);
  assert.deepEqual(c.econ.ensureWallet(g), { ok: false, code: 'retired' });
  assert.deepEqual(c.econ.starter(a), { ok: true, granted: false });
  assert.deepEqual(c.ledger(a).filter((l) => l.kind === 'starter').map((l) => pick(l, LROW)),
    [{ kind: 'starter', item_kind: null, qty_delta: 0, silver_delta: 0, dept_id: null, pass_delta: 0 }], 'zero-delta marker only');
  c.clean();
});

test('skipped course reward and starter stay skipped after the merged guest is forgotten alone', () => {
  const c = setup();
  const acc = c.acct('acc');
  const g = c.guest('tok-forgot');
  assert.equal(c.econ.courseReward(g, 'math-1').granted, true);
  assert.equal(c.econ.starter(g).granted, true);
  // The guest's YEAR completion row is there until YEAR deletes it after ECON's hook (a live merge).
  c.db.prepare("INSERT INTO course_completions (holder, course_id, dept_id, xp, credits, at) VALUES (?, 'math-1', 'math', 0, 0, ?)").run(g, c.now());
  const r = c.year.tx(() => {
    c.db.prepare('UPDATE holders SET merged_into = ?, merged_at = ? WHERE id = ?').run(acc, c.now(), g);
    const paid = c.econ.courseRewardInTx(acc, 'math-1', c.now());
    const merged = c.econ.mergeInTx(g, acc, c.now());
    return { paid, merged };
  });
  assert.equal(r.paid.granted, false);
  assert.equal(c.econ.starter(acc).granted, false);
  const silver = c.econ.stateOf(acc).silver;
  assert.equal(c.econ.forget(g).ok, true);
  assert.equal(c.ledger(g).length, 0);
  assert.deepEqual(c.econ.courseReward(acc, 'math-1'), { ok: true, granted: false });
  assert.deepEqual(c.econ.starter(acc), { ok: true, granted: false });
  assert.equal(c.econ.stateOf(acc).silver, silver, 'no second payment');
  assert.equal(c.ledger(acc).filter((l) => l.silver_delta > 0 && (l.kind === 'course_reward' || l.kind === 'starter')).length, 0);
  c.clean();
});

test('structural invariants: each tampering is reported', () => {
  const types = (c) => [...new Set(c.econ.checkInvariants().map((p) => p.type))].sort();
  const fresh = () => {
    const c = setup();
    const a = c.acct('a');
    c.give(a, 'book.math', 10, { silver: 100 });
    c.give(a, wearItems('common')[0].id, 1);
    c.clean();
    return { c, a, book: c.items(a, 'bag')[0], wear: c.items(a, 'bag')[1] };
  };
  {
    // open listing without its listed row
    const { c, a } = fresh();
    c.db.prepare(`INSERT INTO econ_listings (seller, seller_name, kind, qty_start, qty_left, unit_price, fee, created,
      expires, state) VALUES (?, 's', 'book.math', 1, 1, 20, 1, 0, 1, 'open')`).run(a);
    assert.deepEqual(types(c), ['open_listing']);
  }
  {
    // stack over the stack size (the ledger agrees, so only the stack check fires)
    const { c, a, wear } = fresh();
    c.db.prepare("INSERT INTO econ_ledger (holder, at, kind, item_kind, qty_delta) VALUES (?, 0, 'admin', ?, 1)").run(a, wear.kind);
    c.db.prepare('UPDATE econ_items SET qty = 2 WHERE id = ?').run(wear.id);
    assert.deepEqual(types(c), ['stack']);
  }
  {
    // bag slot beyond the bought pages, and a pending row with a slot
    const { c, book, wear } = fresh();
    c.db.prepare('UPDATE econ_items SET slot = 50 WHERE id = ?').run(book.id);
    assert.deepEqual(types(c), ['slot']);
    c.db.prepare('UPDATE econ_items SET slot = 0 WHERE id = ?').run(book.id);
    c.db.prepare("UPDATE econ_items SET place = 'pending', slot = 7 WHERE id = ?").run(wear.id);
    assert.deepEqual(types(c), ['slot']);
  }
  {
    // worn in the wrong wear slot, and a worn book
    const { c, book, wear } = fresh();
    c.db.prepare("UPDATE econ_items SET place = 'worn', slot = NULL, wear_slot = 'shoes' WHERE id = ?").run(wear.id);
    assert.deepEqual(types(c), ['worn']);
    c.db.prepare("UPDATE econ_items SET place = 'worn', slot = NULL, wear_slot = 'top' WHERE id = ?").run(book.id);
    c.db.prepare("UPDATE econ_items SET wear_slot = 'top2' WHERE id = ?").run(wear.id);
    assert.deepEqual(types(c), ['worn']);
  }
  {
    // a retired guest that still holds something (ledger agrees, so only the retired check fires). While its merge is
    // pending (YEAR merged it, ECON has not run it) that is the account's known debt, not a problem; once
    // econ_merged records it as run, anything left on it is.
    const { c, a } = fresh();
    const g = c.guest('tok-ret');
    c.give(g, 'book.cse', 2);
    c.db.prepare('UPDATE holders SET merged_into = ? WHERE id = ?').run(a, g);
    assert.deepEqual(types(c), [], 'pending: a debt, not corruption');
    assert.deepEqual(c.econ.pendingMerges().map((m) => m.guestId), [g], 'replayed before ECON attaches');
    c.db.prepare('INSERT INTO econ_merged (guest, account, at) VALUES (?, ?, 0)').run(g, a);
    assert.deepEqual(types(c), ['retired_not_empty']);
  }
});

// ---- debts and replays ----

/** A guest paid its starter and the course reward for courseId. */
function paidGuest(c, tok, courseId) {
  const g = c.guest(tok, 'math', { starter: false });
  assert.equal(c.econ.starter(g).granted, true);
  assert.equal(c.econ.courseReward(g, courseId).granted, true);
  return g;
}
const paidRows = (c, h) => c.ledger(h).filter((l) => (l.kind === 'starter' || l.kind === 'course_reward') && l.silver_delta > 0);
const markers = (c, h) => c.ledger(h).filter((l) => (l.kind === 'starter' || l.kind === 'course_reward') && l.silver_delta === 0)
  .map((l) => `${l.kind}:${l.note}`).sort();

test('paid status (a): guest forgotten before the account\'s starter and a deferred course reward pays nothing twice', () => {
  const c = setup();
  const acc = c.acct('acc');
  const g = paidGuest(c, 'tok-pa', 'math-1');
  // YEAR's daily session cap kept math-1 from completing inside the merge: no in-merge hook call.
  assert.equal(c.retire(g, acc).carried, true);
  assert.deepEqual(markers(c, acc), ['course_reward:math-1', 'starter:merged guest']);
  const silver = c.econ.stateOf(acc).silver;
  assert.equal(c.econ.forget(g).ok, true);
  assert.deepEqual(c.econ.starter(acc), { ok: true, granted: false });
  assert.deepEqual(c.econ.courseReward(acc, 'math-1'), { ok: true, granted: false });
  assert.equal(c.econ.stateOf(acc).silver, silver);
  assert.deepEqual(paidRows(c, acc), []);
  assert.deepEqual(markers(c, acc), ['course_reward:math-1', 'starter:merged guest'], 'no duplicate markers');
  c.clean();
});

test('paid status (b): a dropped later merge of a paid guest does not block the account\'s own payments', () => {
  const c = setup({ starters: true });
  const acc = c.acct('acc', 'math', { starter: false });
  // An undeclared first guest: no starter of its own to carry, so the account's own starter is paid, not marked.
  const g1 = c.guest('tok-pb1', null);
  c.give(g1, 'book.cse', 1);
  assert.equal(c.retire(g1, acc).carried, true);
  const g2 = paidGuest(c, 'tok-pb2', 'nres-1');
  // The account's own completion, before the merge (every completion inside YEAR's merge is the merge's),
  // paid; the dropped guest blocks nothing.
  const paid = c.econ.courseReward(acc, 'nres-1');
  const r = c.year.tx(() => {
    c.db.prepare('UPDATE holders SET merged_into = ?, merged_at = ? WHERE id = ?').run(acc, c.now(), g2);
    const merged = c.econ.mergeInTx(g2, acc, c.now());
    return { paid, merged };
  });
  assert.equal(r.paid.granted, true);
  assert.equal(r.merged.dropped, true);
  // No starter is derived at a merge (the account is not in the launch snapshot); its own declaration, seen
  // by ECON (here the starter call), pays it once, after the dropped merge too.
  assert.equal(c.econ.starter(acc).granted, true);
  assert.deepEqual(markers(c, acc), []);
  assert.equal(paidRows(c, acc).length, 2);
  c.clean();
});

test('paid status (c): a paid guest that spent everything still carries (its grant rows are markers, and markers decide), and its markers never stand in for the account\'s own payments', () => {
  const c = setup();
  const acc = c.acct('acc');
  const g = paidGuest(c, 'tok-pc', 'econ-1');
  for (const it of c.items(g)) assert.equal(c.econ.destroy(g, it.id, it.qty).ok, true);
  // Spent on nothing that lasts (a bought page would carry, below): an admin takes the Wolf Bucks.
  assert.equal(adjust(c.year, c.econ, g, { silver: -c.econ.stateOf(g).silver }, 'test: spent', c.now()).ok, true);
  assert.deepEqual({ ...c.econ.stateOf(g), rev: 0 }, { rev: 0, silver: 0, pages: 1, items: [], passes: {}, enrol: [], tasksDone: 0, progress: {}, guideDone: false });
  // The account's own completion and starter, before the merge (every completion inside YEAR's merge is the
  // merge's), paid; the empty guest blocks nothing.
  const paid = c.econ.courseReward(acc, 'econ-1');
  const starter = c.econ.starter(acc);
  const r = c.year.tx(() => {
    c.db.prepare('UPDATE holders SET merged_into = ?, merged_at = ? WHERE id = ?').run(acc, c.now(), g);
    const merged = c.econ.mergeInTx(g, acc, c.now());
    return { paid, starter, merged };
  });
  assert.equal(r.paid.granted, true);
  assert.equal(r.starter.granted, true);
  assert.deepEqual(r.merged, { ok: true, carried: true, dropped: false, silver: 0, silverDropped: 0, passes: {}, items: {} });
  assert.deepEqual(markers(c, acc), [], 'the account has its own rows of both kinds, so no guest marker moves');
  assert.equal(paidRows(c, acc).length, 2);
  c.clean();
});

test('paid status (c2): a paid guest whose only asset is page II carries it, so its payments count once (6.1)', () => {
  const c = setup();
  const acc = c.acct('acc');
  const g = paidGuest(c, 'tok-pc2', 'econ-1');
  c.give(g, 'chest.book', 1, { silver: PAGE_PRICES[1] - STARTER_GRANT.silver - COURSE_REWARD.silver });
  for (const it of c.items(g)) assert.equal(c.econ.destroy(g, it.id, it.qty).ok, true);
  assert.equal(c.econ.pageBuy(g).ok, true);
  // The guest's YEAR completion row is there until YEAR deletes it after ECON's hook (a live merge).
  c.db.prepare("INSERT INTO course_completions (holder, course_id, dept_id, xp, credits, at) VALUES (?, 'econ-1', 'econ', 0, 0, ?)").run(g, c.now());
  const r = c.year.tx(() => {
    c.db.prepare('UPDATE holders SET merged_into = ?, merged_at = ? WHERE id = ?').run(acc, c.now(), g);
    const paid = c.econ.courseRewardInTx(acc, 'econ-1', c.now());
    const merged = c.econ.mergeInTx(g, acc, c.now());
    return { paid, merged };
  });
  assert.equal(r.merged.carried, true);
  assert.equal(r.merged.pages, 2);
  assert.equal(r.paid.granted, false, 'the merge brought econ-1: carried, not paid; the guest\'s value arrived as the page');
  // No starter is derived inside a merge; the carrying merge's marker closes the account's own later one.
  assert.equal(c.econ.starter(acc).granted, false);
  assert.deepEqual(markers(c, acc), ['course_reward:econ-1', 'starter:merged guest']);
  assert.equal(paidRows(c, acc).length, 0);
  assert.equal(c.econ.stateOf(acc).pages, 2);
  c.clean();
});

// ---- Bag pages and pacing across a guest merge (spec 6.1) ----

/** A guest that bought page II (2000 WB) and holds `extra` books.math besides. */
function pageGuest(c, tok, extra = 0) {
  const g = c.guest(tok);
  c.give(g, 'chest.book', 1, { silver: PAGE_PRICES[1] });
  c.econ.destroy(g, c.items(g, 'bag')[0].id, 1);
  if (extra > 0) c.give(g, 'book.math', extra);
  assert.deepEqual(c.econ.pageBuy(g), { ok: true, pages: 2, price: PAGE_PRICES[1] });
  return g;
}
/** An account that bought page II and keeps `silver` WB. */
function pageAccount(c, pid, silver = 0) {
  const a = c.acct(pid);
  c.give(a, 'chest.book', 1, { silver: PAGE_PRICES[1] + silver });
  c.econ.destroy(a, c.items(a, 'bag')[0].id, 1);
  assert.equal(c.econ.pageBuy(a).ok, true);
  return a;
}
const pageRows = (c, h) => c.ledger(h).filter((l) => /^pages \d$/.test(l.note || '') || l.kind === 'page_refund')
  .map((l) => [l.kind, l.note, l.silver_delta]);

test('pages: a guest-only page II arrives (account 1 -> 2 pages), no refund; the guest is back at 1', () => {
  const c = setup({ starters: true });
  const acc = c.acct('acc');
  const g = pageGuest(c, 'tok-pg1');
  const m = c.retire(g, acc);
  assert.equal(m.carried, true);
  assert.deepEqual([m.pages, m.pageRefund, m.pageRefundDropped], [2, 0, 0]);
  assert.equal(c.econ.stateOf(acc).pages, 2);
  assert.equal(c.econ.stateOf(acc).silver, 0);
  assert.equal(c.econ.stateOf(g).pages, 1);
  assert.deepEqual(pageRows(c, acc), [['merge_in', 'pages 2', 0]]);
  assert.deepEqual(pageRows(c, g), [['merge_out', 'pages 2', 0]]);
  c.clean();
});

test('pages: both bought page II: the account keeps 2 pages and gets the guest\'s 2000 WB back once (page_refund), outside the 1,000 merge cap', () => {
  const c = setup({ starters: true });
  const acc = pageAccount(c, 'acc', 10);
  const g = pageGuest(c, 'tok-pg2');
  c.give(g, 'book.math', 1, { silver: 1500 }); // guest Wolf Bucks still capped at MERGE_SILVER_CAP
  const m = c.retire(g, acc);
  assert.deepEqual([m.carried, m.pages, m.pageRefund, m.pageRefundDropped, m.silver, m.silverDropped],
    [true, 2, PAGE_PRICES[1], 0, MERGE_SILVER_CAP, 1500 - MERGE_SILVER_CAP]);
  const st = c.econ.stateOf(acc);
  assert.equal(st.pages, 2);
  assert.equal(st.silver, 10 + PAGE_PRICES[1] + MERGE_SILVER_CAP);
  assert.deepEqual(pageRows(c, acc), [['page_refund', `guest ${g} pages 2`, PAGE_PRICES[1]]]);
  assert.equal(c.ledger(acc).filter((l) => l.kind === 'page_refund').length, 1);
  // The admin report lists the new kind.
  const lines = report(c.year, c.econ, { days: 2, now: c.now() }).lines.join('\n');
  assert.match(lines, /page_refund=\+2000\/-0/);
  assert.match(lines, /invariants: clean/);
  c.clean();
});

test('pages: a guest page plus items: the page arrives first, so the items land in the account\'s page II slots', () => {
  const c = setup();
  const acc = c.acct('acc');
  // Fill the account's page I: 9 department book kinds x 5 full stacks = SLOTS_PER_PAGE slots.
  const books = ITEMS.filter((i) => i.category === 'book' && !i.courseId);
  for (const b of books) c.give(acc, b.id, b.stack * (SLOTS_PER_PAGE / books.length));
  assert.equal(c.items(acc, 'bag').length, SLOTS_PER_PAGE, 'page I is full');
  const g = pageGuest(c, 'tok-pg3', 5);
  const m = c.retire(g, acc);
  assert.equal(m.pages, 2);
  assert.equal(m.items['book.math'], 5);
  const arrived = c.items(acc).filter((i) => i.kind === 'book.math' && i.bound);
  assert.equal(arrived.reduce((n, i) => n + i.qty, 0), 5);
  assert.ok(arrived.every((i) => i.place === 'bag' && i.slot >= SLOTS_PER_PAGE), JSON.stringify(arrived));
  assert.equal(c.items(acc, 'pending').length, 0, 'nothing had to wait in Pending');
  c.clean();
});

test('pages: a dropped (second) merge still gives the account the guest\'s page (max) but refunds nothing; the guest is back at 1', () => {
  const c = setup({ starters: true });
  const acc = c.acct('acc');
  const g1 = c.guest('tok-pg4a');
  c.give(g1, 'book.cse', 1);
  assert.equal(c.retire(g1, acc).carried, true);
  const g2 = pageGuest(c, 'tok-pg4b', 2);
  const m = c.retire(g2, acc);
  assert.deepEqual(m, { ok: true, carried: false, dropped: true, pages: 2 });
  assert.equal(c.econ.stateOf(acc).pages, 2);
  assert.equal(c.econ.stateOf(g2).pages, 1);
  assert.deepEqual(pageRows(c, g2), [['merge_drop', 'pages 2', 0]]);
  assert.deepEqual(pageRows(c, acc), [['merge_in', 'pages 2', 0]]);
  // Both had page II on a dropped merge: nothing more (its Wolf Bucks are dropped too).
  const g3 = pageGuest(c, 'tok-pg4c');
  assert.deepEqual(c.retire(g3, acc), { ok: true, carried: false, dropped: true, pages: 2 });
  assert.equal(c.ledger(acc).filter((l) => l.kind === 'page_refund').length, 0);
  assert.equal(c.econ.stateOf(acc).silver, 0);
  c.clean();
});

test('pages: the guest\'s page_buy req resent on the account replays the stored result, charges nothing, adds no page; forget clears it all', () => {
  const c = setup();
  const acc = pageAccount(c, 'acc', 300);
  const g = c.guest('tok-pg5');
  c.give(g, 'chest.book', 1, { silver: PAGE_PRICES[1] });
  c.econ.destroy(g, c.items(g, 'bag')[0].id, 1);
  const req = 'page-req-5';
  const r1 = c.econ.withRequest(g, req, () => c.econ.pageBuyInTx(g));
  assert.deepEqual(r1, { ok: true, pages: 2, price: PAGE_PRICES[1] });
  c.advance(30000);
  assert.equal(c.retire(g, acc).pageRefund, PAGE_PRICES[1]);
  const after = c.econ.stateOf(acc);
  assert.deepEqual(c.econ.withRequest(acc, req, () => c.econ.pageBuyInTx(acc)), r1);
  assert.deepEqual([c.econ.stateOf(acc).silver, c.econ.stateOf(acc).pages], [after.silver, 2]);
  assert.equal(c.ledger(acc).filter((l) => l.kind === 'page_refund').length, 1, 'the replay refunds nothing more');
  assert.equal(c.ledger(acc).filter((l) => l.kind === 'page_buy').length, 1, 'only the account\'s own buy');
  c.clean();
  // Forget the account and its merged guest (YEAR's forgetAccount): wallets, page rows and refunds go.
  c.econ.forget(acc);
  c.econ.forget(g);
  for (const h of [acc, g]) {
    assert.equal(c.db.prepare('SELECT COUNT(*) AS n FROM econ_wallet WHERE holder = ?').get(h).n, 0);
    assert.equal(c.db.prepare('SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ?').get(h).n, 0);
    assert.equal(c.db.prepare('SELECT COUNT(*) AS n FROM econ_requests WHERE holder = ?').get(h).n, 0);
  }
  c.clean();
});

test('pages invariant: a page with no page_buy or merge_in row behind it, or a retired guest above 1, is reported', () => {
  const c = setup();
  const a = c.acct('a');
  c.give(a, 'book.math', 1);
  c.db.prepare('UPDATE econ_wallet SET bag_pages = 2 WHERE holder = ?').run(a);
  assert.deepEqual(c.econ.checkInvariants(), [{ type: 'pages', holder: a, pages: 2, ledger: 1 }]);
  c.db.prepare('UPDATE econ_wallet SET bag_pages = 1 WHERE holder = ?').run(a);
  const acc = c.acct('acc');
  const g = pageGuest(c, 'tok-pg6');
  c.retire(g, acc);
  c.clean();
  c.db.prepare('UPDATE econ_wallet SET bag_pages = 2 WHERE holder = ?').run(g);
  assert.deepEqual(c.econ.checkInvariants(), [{ type: 'pages', holder: g, pages: 2, ledger: 1 }]);
});

test('pacing across a merge (6.1): the 20 s claim gap runs from the guest\'s last claim; today\'s paid claims and counter books count for the account', () => {
  const c = setup();
  const acc = c.acct('acc');
  const g = c.guest('tok-pace');
  const gt = withTasks(c, g, ['math-1']);
  const paid = [];
  for (let i = 0; i < 2; i++) {
    const open = c.econ.openTasks(g);
    paid.push(claimAt(c, g, open[0].seq));
    c.advance(TASK_MIN_GAP_MS);
  }
  assert.deepEqual(paid.map((r) => r.silver), [TASK_REWARD.silver, TASK_REWARD.silver]);
  assert.ok(gt.length > 0);
  c.give(g, 'book.math', 4);
  assert.equal(c.econ.counterSell(g, 'book.math', 4, renoDayKey(c.now())).ok, true);
  const lastClaim = Number(c.db.prepare('SELECT last_task_at FROM econ_wallet WHERE holder = ?').get(g).last_task_at);
  c.advance(-TASK_MIN_GAP_MS + 5000); // 5 s after the guest's last claim
  const at = c.now();
  assert.equal(at, lastClaim + 5000);
  c.retire(g, acc);
  assert.equal(Number(c.db.prepare('SELECT last_task_at FROM econ_wallet WHERE holder = ?').get(acc).last_task_at), lastClaim);
  const day = c.ledger(acc).filter((l) => l.kind === 'merge_in' && l.item_kind == null && /^(tasks|counter) /.test(l.note || ''))
    .map((l) => [l.note.split(' ')[0], Number(l.note.split(' ')[2]), l.silver_delta, l.counterparty]);
  assert.deepEqual(day, [['tasks', 2, 0, g], ['counter', 4, 0, g]]);

  // The account (enrolled itself) may not claim before the guest's 20 s are over, and has one paid claim left today.
  const open = withTasks(c, acc, ['math-1']);
  c.econ.markArrived(acc, open[0].seq, at);
  assert.deepEqual(c.econ.claimTask(acc, open[0].seq, at), { ok: false, code: 'task_too_soon', retryMs: TASK_MIN_GAP_MS - 5000 });
  assert.deepEqual(c.econ.taskCaps(acc, at), { bonusLeft: TASK_BONUS_PER_DAY - 2, readyAt: lastClaim + TASK_MIN_GAP_MS });
  c.advance(TASK_MIN_GAP_MS);
  assert.equal(c.econ.claimTask(acc, open[0].seq, c.now()).silver, TASK_REWARD.silver, 'the third paid claim of the day');
  c.advance(TASK_MIN_GAP_MS);
  const o2 = c.econ.openTasks(acc);
  c.econ.markArrived(acc, o2[0].seq, c.now() - TASK_DWELL_MS);
  assert.equal(c.econ.claimTask(acc, o2[0].seq, c.now()).silver, 0, 'no fourth paid claim');
  // Counter: 4 of 6 books already sold today by the guest.
  c.give(acc, 'book.cse', 3);
  assert.deepEqual(c.econ.counterSell(acc, 'book.cse', 3, renoDayKey(c.now())), { ok: false, code: 'daily_cap', left: COUNTER.dailyBooks - 4 });
  assert.equal(c.econ.counterSell(acc, 'book.cse', 2, renoDayKey(c.now())).ok, true);
  assert.equal(c.econ.counterOn(acc, renoDayKey(c.now())), COUNTER.dailyBooks);
  c.clean();
});

test('welcome across a merge (6.1): a pre-launch guest\'s welcome arrives with its Wolf Bucks; a launch-time account keeps its own (paid by merge step b; no marker against it)', () => {
  const c = setup({ econDelayMs: 60000, starters: true });
  const old = Number(c.pre.account.id); // existed at launch
  const g = c.guest('tok-wel');
  // The guest existed at launch too (the launch marker covers its id).
  c.db.prepare("UPDATE econ_meta SET v = ? WHERE k = 'welcome_max_holder'").run(String(g));
  assert.deepEqual(c.econ.welcome(g), { ok: true, granted: true, silver: WELCOME_SILVER });
  const m = c.retire(g, old);
  assert.equal(m.silver, WELCOME_SILVER);
  // The account's own launch welcome was settled by merge step (b), before the body; a hello pays nothing.
  assert.deepEqual(c.econ.welcome(old), { ok: true, granted: false });
  assert.deepEqual(c.ledger(old).filter((l) => l.kind === 'welcome').map((l) => [l.silver_delta, l.note, l.counterparty]), [[WELCOME_SILVER, null, null]]);
  assert.equal(c.econ.stateOf(old).silver, 2 * WELCOME_SILVER, 'the account\'s own welcome and the carried guest\'s, each once');
  assert.deepEqual(c.econ.welcome(old), { ok: true, granted: false });
  c.clean();
});

// ---- starters and welcomes ----

test('merges YEAR made while ECON was off: replayPendingMerges runs them all in YEAR\'s order as if online; page and items arrive, the 2nd is dropped, once only', () => {
  const c = setup({ starters: true });
  const acc = c.acct('acc');
  const g1 = pageGuest(c, 'tok-off1', 2);
  const g2 = c.guest('tok-off2');
  c.give(g2, 'book.cse', 1, { silver: 50 });
  // YEAR merges both with no ECON hook: only YEAR's holders rows change (ECON's rows stay on the guests).
  const yearMerge = (g) => c.db.prepare('UPDATE holders SET merged_into = ?, merged_at = ? WHERE id = ?').run(acc, c.now(), g);
  yearMerge(g1);
  c.advance(1000);
  yearMerge(g2);
  // Pending: the value on the retired guests is the account's known debt, not an invariant problem.
  assert.deepEqual(c.econ.checkInvariants(), [], 'pending merges are a debt, not corruption');
  assert.equal(c.econ.debtOf(acc), null, 'a merge is never a holder debt (no starter derived after launch)');
  assert.deepEqual(c.econ.pendingMerges().map((m) => m.guestId), [g1, g2]);
  assert.deepEqual(c.econ.replayPendingMerges(), { ok: true, replayed: 2 });
  assert.deepEqual(c.db.prepare('SELECT guest FROM econ_merged WHERE account = ? ORDER BY rowid').all(acc).map((x) => Number(x.guest)), [g1, g2]);
  const st = c.econ.stateOf(acc);
  assert.equal(st.pages, 2, 'the paid page arrived');
  assert.equal(st.items.filter((i) => i.kind === 'book.math' && i.bound).reduce((n, i) => n + i.qty, 0), 2);
  assert.equal(st.items.some((i) => i.kind === 'book.cse'), false, 'the second guest is dropped');
  assert.equal(st.silver, 0);
  assert.deepEqual([c.econ.stateOf(g1).pages, c.econ.stateOf(g2).silver], [1, 0]);
  assert.deepEqual(c.econ.replayPendingMerges(), { ok: true, replayed: 0 }, 'once only');
  assert.deepEqual(c.econ.pendingMerges(), []);
  assert.deepEqual(c.year.tx(() => c.econ.mergeInTx(g1, acc, c.now())), { ok: true, carried: false, dropped: false, already: true });
  c.clean();
});

test('pacing across midnight: 3 paid claims and 6 books on Dec 5, merge at 00:00:05 Dec 6, clock back to 23:59:50 Dec 5: no 4th bonus, no 7th book', () => {
  let clock = Date.parse('2026-12-06T07:30:00Z'); // 23:30 on Dec 5 in Reno
  const now = () => clock;
  const ys = openYearStore({ file: ':memory:', now });
  const es = openEconStore({ yearStore: ys, now });
  ys.setEconHooks({ mergeInTx: es.mergeInTx });
  try {
    const g = Number(ys.createGuest('tok-midnight').id);
    const a = Number(ys.account('midnight-acc').id);
    for (const h of [g, a]) {
      ys.grantDeed(h, 'q:test-level', 5000);
      assert.equal(ys.declareDepartment(h, 'math').ok, true);
      assert.equal(es.enrol(h, 'math-1').ok, true);
      es.fillTasks(h, now());
    }
    es.grant(a, 'book.math', 1, { ledgerKind: 'admin', system: true });
    const day = renoDayKey(now());
    assert.equal(day, '2026-12-05');
    for (let i = 0; i < 3; i++) {
      const task = es.openTasks(g)[0];
      es.markArrived(g, task.seq, now());
      clock += TASK_DWELL_MS;
      assert.equal(es.claimTask(g, task.seq, now()).silver, TASK_REWARD.silver);
      clock += TASK_MIN_GAP_MS;
    }
    es.grant(g, 'book.math', 6, { ledgerKind: 'admin', system: true });
    assert.equal(es.counterSell(g, 'book.math', 6, day).silver, 6 * COUNTER.bookPrice);
    clock = Date.parse('2026-12-06T08:00:05Z'); // 00:00:05 on Dec 6 in Reno
    assert.equal(renoDayKey(now()), '2026-12-06');
    assert.equal(ys.mergeGuestToAccount(g, a, now()).merged, true);
    clock = Date.parse('2026-12-06T07:59:50Z'); // the clock is set back to 23:59:50 on Dec 5
    assert.equal(renoDayKey(now()), day);
    assert.deepEqual({ bonusLeft: es.taskCaps(a, now()).bonusLeft, counterLeft: COUNTER.dailyBooks - es.counterOn(a, day) },
      { bonusLeft: 0, counterLeft: 0 });
    const task = es.openTasks(a)[0];
    es.markArrived(a, task.seq, now());
    clock += TASK_DWELL_MS;
    const claim = es.claimTask(a, task.seq, now());
    assert.equal(claim.ok, true);
    assert.deepEqual([claim.silver, claim.xp, claim.deedKey], [0, 0, null], 'the 4th claim of Dec 5 pays no bonus');
    assert.deepEqual(es.counterSell(a, 'book.math', 1, day), { ok: false, code: 'daily_cap', left: 0 }, 'the 7th book of Dec 5 is refused');
    assert.deepEqual(es.checkInvariants(), []);
  } finally {
    ys.close();
  }
});

test('a resend after pruning: one chest opened from 2 and one book sold; 8 days, prune; both resends answer stale_req and nothing runs', () => {
  const c = setup();
  const a = c.acct('a');
  c.give(a, 'chest.book', 2);
  const chest = c.items(a, 'bag').find((i) => i.kind === 'chest.book');
  c.give(a, 'book.math', 2);
  const day = () => renoDayKey(c.now());
  const sell = () => c.econ.withRequest(a, 'old_counter_sale', () => c.econ.counterSellInTx(a, 'book.math', 1, day()));
  const open = () => c.econ.withRequest(a, 'read_old_chest', () => c.econ.openContainerInTx(a, chest.id, {}));
  assert.equal(sell().silver, COUNTER.bookPrice);
  assert.equal(open().ok, true);
  const opens = () => c.ledger(a).filter((l) => l.kind === 'chest_open' && l.item_kind === 'chest.book').length;
  const snap = () => ({ chests: c.items(a).find((i) => i.id === chest.id)?.qty ?? 0, silver: c.econ.stateOf(a).silver, opens: opens(),
    sales: c.ledger(a).filter((l) => l.kind === 'counter_sell').length });
  const before = snap();
  assert.deepEqual(before, { chests: 1, silver: COUNTER.bookPrice, opens: 1, sales: 1 });
  assert.deepEqual(open(), JSON.parse(c.db.prepare("SELECT result FROM econ_requests WHERE holder = ? AND req_id = 'read_old_chest'").get(a).result),
    'inside the window: the stored result');
  c.advance(8 * 86400000);
  assert.equal(c.econ.pruneRequests(), 2);
  assert.deepEqual(sell(), { ok: false, code: 'stale_req' });
  assert.deepEqual(open(), { ok: false, code: 'stale_req' });
  assert.deepEqual(snap(), before, 'no second open, no second payout');
  // The tombstone outlives the result for REQUEST_TOMB_TTL_MS (400 days), then goes.
  c.advance(390 * 86400000);
  assert.equal(c.econ.pruneRequests(), 0);
  assert.deepEqual(sell(), { ok: false, code: 'stale_req' });
  c.advance(11 * 86400000);
  c.econ.pruneRequests();
  assert.equal(c.db.prepare('SELECT COUNT(*) AS n FROM econ_requests WHERE holder = ?').get(a).n, 0);
  c.clean();
});

test('task XP deed in the claim (P1): a paid claim commits its deed with it; a deed YEAR cannot write rolls the claim back whole; unpaid claims write none', () => {
  const c = setup();
  const a = c.acct('a');
  withTasks(c, a, ['math-1']);
  const seq = c.econ.openTasks(a)[0].seq;
  const rows0 = c.ledger(a).length;
  const real = c.year.grantDeedInTx;
  c.year.grantDeedInTx = () => { throw new Error('injected deed failure'); };
  try { assert.throws(() => claimAt(c, a, seq), /injected deed failure/); } finally { c.year.grantDeedInTx = real; }
  assert.equal(c.ledger(a).length, rows0, 'no ledger row');
  assert.equal(c.econ.stateOf(a).silver, 0);
  assert.ok(c.econ.openTasks(a).some((d) => d.seq === seq), 'the task is still open');
  const r = claimAt(c, a, seq);
  assert.equal(r.xp, TASK_REWARD.xp);
  assert.equal(c.year.hasDeed(a, r.deedKey), true, 'committed with the claim');
  // The deed written outside a transaction is refused (grantDeedInTx needs the caller's transaction).
  assert.throws(() => c.year.grantDeedInTx(a, 'e:t:x:1', 1), /inside a transaction/);
  // Unpaid claims (after the daily bonus) name and write no deed.
  for (let i = 0; i < 3; i++) { c.advance(TASK_MIN_GAP_MS); claimAt(c, a, c.econ.openTasks(a)[0].seq); }
  assert.equal(c.ledger(a).filter((l) => l.kind === 'task_reward' && / e:t:/.test(l.note)).length, TASK_BONUS_PER_DAY);
  const deeds = c.db.prepare("SELECT COUNT(*) AS n FROM deeds WHERE holder = ? AND deed_key LIKE 'e:t:%'").get(a).n;
  assert.equal(Number(deeds), TASK_BONUS_PER_DAY);
  c.clean();
});

// ---- request receipts ----

test('merge copies every request id of the guest: results inside 7 days as they are, older ones (pruned or not yet) as tombstones', () => {
  const c = setup();
  const acc = c.acct('acc');
  const g = c.guest('tok-reqs');
  c.give(g, 'book.math', 3);
  const sell = (req) => c.econ.withRequest(g, req, () => c.econ.counterSellInTx(g, 'book.math', 1, renoDayKey(c.now())));
  assert.equal(sell('pruned-req-1').ok, true);
  c.advance(8 * 86400000);
  assert.equal(c.econ.pruneRequests(), 1); // now a tombstone on the guest
  assert.equal(sell('stale-req-01').ok, true); // will be 8 days old, not yet pruned, at the merge
  c.advance(8 * 86400000);
  assert.equal(sell('fresh-req-01').ok, true);
  c.advance(11 * 60000);
  c.retire(g, acc);
  const rows = Object.fromEntries(c.db.prepare('SELECT req_id, result FROM econ_requests WHERE holder = ?').all(acc).map((r) => [r.req_id, r.result]));
  assert.deepEqual(Object.keys(rows).sort(), ['fresh-req-01', 'pruned-req-1', 'stale-req-01']);
  assert.deepEqual([rows['pruned-req-1'], rows['stale-req-01']], ['', '']);
  assert.notEqual(rows['fresh-req-01'], '');
  const resend = (req) => c.econ.withRequest(acc, req, () => { throw new Error('must not run'); });
  assert.deepEqual([resend('pruned-req-1'), resend('stale-req-01')], [{ ok: false, code: 'stale_req' }, { ok: false, code: 'stale_req' }]);
  assert.deepEqual(resend('fresh-req-01'), JSON.parse(rows['fresh-req-01']));
  c.clean();
});

test('ECON-off merges are replayed before a live one: A merged by YEAR alone (90 WB), replayed, then B live (7 WB): A carries, B drops', () => {
  let clock = T0;
  const now = () => clock;
  const ys = openYearStore({ file: ':memory:', now });
  const es = openEconStore({ yearStore: ys, now });
  try {
    const a = Number(ys.account('order-acc').id);
    const g1 = Number(ys.createGuest('order-a').id);
    const g2 = Number(ys.createGuest('order-b').id);
    es.grant(g1, 'book.math', 1, { ledgerKind: 'admin', silver: 90, system: true });
    es.grant(g2, 'book.cse', 1, { ledgerKind: 'admin', silver: 7, system: true });
    assert.equal(ys.mergeGuestToAccount(g1, a, now()).merged, true); // no ECON hooks registered yet: YEAR alone
    clock += 5000;
    // What ECON's attach does before it registers its hooks (index.js attachEconOn).
    assert.deepEqual(es.replayPendingMerges(), { ok: true, replayed: 1 });
    ys.setEconHooks({ mergeInTx: es.mergeInTx });
    assert.equal(ys.mergeGuestToAccount(g2, a, now()).merged, true);
    const st = es.stateOf(a);
    assert.equal(st.silver, 90);
    assert.deepEqual(st.items.map((i) => i.kind), ['book.math']);
    assert.deepEqual(ys.db.prepare('SELECT guest FROM econ_merged ORDER BY at, guest').all().map((r) => r.guest), [g1, g2]);
    assert.deepEqual(es.checkInvariants(), []);
    assert.deepEqual(es.pendingMerges(), []);
  } finally { ys.close(); }
});

test('paid status (d): YEAR\'s in-merge order pays exactly once', () => {
  const c = setup();
  const acc = c.acct('acc');
  const g = paidGuest(c, 'tok-pd', 'math-1');
  // The guest's YEAR completion row is there until YEAR deletes it after ECON's hook (a live merge).
  c.db.prepare("INSERT INTO course_completions (holder, course_id, dept_id, xp, credits, at) VALUES (?, 'math-1', 'math', 0, 0, ?)").run(g, c.now());
  const r = c.year.tx(() => {
    c.db.prepare('UPDATE holders SET merged_into = ?, merged_at = ? WHERE id = ?').run(acc, c.now(), g);
    const paid = c.econ.courseRewardInTx(acc, 'math-1', c.now());
    const merged = c.econ.mergeInTx(g, acc, c.now());
    return { paid, merged };
  });
  // The merge-brought completion is carried, not paid; no starter is derived inside a merge.
  assert.deepEqual(r.paid, { ok: true, granted: false, merged: true });
  assert.equal(r.merged.carried, true);
  assert.deepEqual(paidRows(c, acc), []);
  assert.deepEqual(markers(c, acc), ['course_reward:math-1', 'starter:merged guest'], 'one marker each');
  assert.equal(c.econ.stateOf(acc).silver, STARTER_GRANT.silver + COURSE_REWARD.silver, 'the guest\'s Silver, once');
  // Later calls stay unpaid.
  assert.equal(c.econ.starter(acc).granted, false);
  assert.equal(c.econ.courseReward(acc, 'math-1').granted, false);
  c.clean();
});

test('dwell check: a tampered arrived_at never claims; one from before the task existed counts from the creation', () => {
  const c = setup();
  const a = c.acct('a');
  const [first] = withTasks(c, a, ['cse-1']);
  const seq = first.seq;
  const created = c.econ.openTasks(a).find((x) => x.seq === seq).created;
  const setArr = c.db.prepare('UPDATE econ_tasks SET arrived_at = ? WHERE holder = ? AND seq = ?');
  const tampered = ['', '  ', '\t', '0x10', '0b10', '0o10', 'abc', new Uint8Array(0), -5, null];
  for (const v of tampered) {
    setArr.run(v, a, seq);
    const label = typeof v === 'string' ? JSON.stringify(v) : String(v);
    const before = dumpAll(c.db);
    assert.deepEqual(c.econ.claimTask(a, seq, c.now() + 10000), { ok: false, code: 'too_soon_at_place' }, label);
    assert.equal(dumpAll(c.db), before, label);
  }
  // The blob arrives in JS as a Uint8Array, the strings as strings: refused.
  c.db.prepare("UPDATE econ_tasks SET arrived_at = X'' WHERE holder = ? AND seq = ?").run(a, seq);
  assert.deepEqual(c.econ.claimTask(a, seq, c.now() + 10000), { ok: false, code: 'too_soon_at_place' }, "X''");
  // An arrival from before the task existed (a server clock set back): the dwell runs from the creation instead
  // (max(arrival, created)), never from the earlier arrival. '1' is turned into an integer by the column's affinity.
  for (const v of ['1', created - 86400000]) {
    setArr.run(v, a, seq);
    assert.deepEqual(c.econ.claimTask(a, seq, created + TASK_DWELL_MS - 1), { ok: false, code: 'too_soon_at_place' }, String(v));
  }
  assert.equal(c.db.prepare('SELECT typeof(arrived_at) AS t FROM econ_tasks WHERE holder = ? AND seq = ?').get(a, seq).t, 'integer');
  // An arrival after the creation: the dwell runs from the arrival.
  setArr.run(created + 5000, a, seq);
  assert.deepEqual(c.econ.claimTask(a, seq, created + 5000 + TASK_DWELL_MS - 1), { ok: false, code: 'too_soon_at_place' });
  setArr.run(created - 86400000, a, seq);
  assert.equal(c.econ.claimTask(a, seq, created + TASK_DWELL_MS).ok, true, 'from the creation');
  c.clean();
});

test('welcome by the launch marker (P3): ids up to welcome_max_holder get it whatever holders.created says; a later holder never does, even back-dated', () => {
  const c = setup({ econDelayMs: 60000 });
  const old = Number(c.pre.account.id);
  assert.equal(c.econ.meta('welcome_max_holder'), String(old), 'the highest holders.id when ECON launched');
  const late = c.acct('late-account');
  c.db.prepare('UPDATE holders SET created = ? WHERE id = ?').run(T0 - 999_999, late); // back-dated: still after launch
  assert.deepEqual(c.econ.welcome(late), { ok: true, granted: false });
  for (const odd of ["''", "'abc'", String(c.now() + 1e9)]) {
    c.db.prepare(`UPDATE holders SET created = ${odd} WHERE id = ?`).run(old);
  }
  assert.deepEqual(c.econ.welcome(old), { ok: true, granted: true, silver: WELCOME_SILVER }, 'created is not read');
  assert.deepEqual(c.econ.welcome(old), { ok: true, granted: false }, 'once');
  c.clean();
});

// ---- more merges ----

test('merge enrolment needs a major on the account; grandfathered rows still carry; a carried major lets them land', () => {
  const c = setup();
  const u = c.acct('undeclared', null);
  const g = c.guest('tok-nm');
  assert.equal(c.econ.enrol(g, 'math-1').ok, true);
  assert.equal((grand(c, g, 'nres-1'), c.econ.enrol(g, 'nres-1')).ok, true);
  // Enrolments never decide the carry: an empty merge, and the rows still move under the rules.
  assert.equal(c.retire(g, u).carried, false);
  assert.deepEqual(c.econ.enrolled(u).map((e) => [e.courseId, e.grandfathered]), [['nres-1', true]]);

  // YEAR's setDept (the guest's department, level >= 5) runs before econ.mergeInTx: then the course lands.
  const u2 = c.acct('undeclared-2', null);
  const g2 = c.guest('tok-nm2', 'nursing');
  assert.equal(c.econ.enrol(g2, 'math-1').ok, true);
  const r = c.year.tx(() => {
    c.db.prepare('UPDATE holders SET merged_into = ?, merged_at = ? WHERE id = ?').run(u2, c.now(), g2);
    c.db.prepare("UPDATE holders SET department = 'nursing' WHERE id = ?").run(u2);
    return c.econ.mergeInTx(g2, u2, c.now());
  });
  assert.equal(r.carried, false);
  assert.deepEqual(c.econ.enrolled(u2).map((e) => [e.courseId, e.grandfathered]), [['math-1', false]]);
  c.clean();
});

test('times above MAX_TIME_MS (9e15, 2**53) are bad_args and write nothing', () => {
  const c = setup();
  const a = c.acct('a');
  const g = c.guest('tok-big');
  c.give(g, 'book.cse', 1);
  withTasks(c, a, ['math-1']);
  c.econ.markArrived(a, 1, c.now());
  for (const t of [9e15, 2 ** 53, MAX_TIME_MS + 1]) {
    const before = dumpAll(c.db);
    for (const [label, call] of [
      ['claimTask', () => c.econ.claimTask(a, 1, t)],
      ['markArrived', () => c.econ.markArrived(a, 2, t)],
      ['sessionChest', () => c.econ.sessionChest(a, 'math-1', t)],
      ['fillTasks', () => c.econ.fillTasks(a, t)],
      ['grant', () => c.econ.grant(a, 'book.math', 1, { ledgerKind: 'admin', system: true, at: t })],
      ['merge', () => c.econ.merge(g, a, t)],
    ]) {
      let r;
      assert.doesNotThrow(() => { r = call(); }, `${label} ${t}`);
      assert.deepEqual(r, { ok: false, code: 'bad_args' }, `${label} ${t}`);
    }
    assert.equal(dumpAll(c.db), before, String(t));
  }
  assert.equal(isTime(MAX_TIME_MS), true);
  assert.equal(c.econ.openTasks(a)[1].arrivedAt, null);
  assert.throws(() => c.econ.markArrivedInTx(a, 2, c.now()), /inside a transaction/);
  assert.throws(() => c.econ.clearArrivedInTx(a, 2), /inside a transaction/);
  assert.throws(() => c.econ.sessionChestInTx(a, 'math-1', c.now()), /inside a transaction/);
  assert.throws(() => c.econ.fillTasksInTx(a, c.now()), /inside a transaction/);
  c.clean();
});

test('need/pity totals above MAX_WEIGHT_TOTAL are bad_args with the default crypto rng', () => {
  const c = setup({ seed: null });
  const a = c.acct('a');
  c.give(a, 'chest.book', 2);
  const chest = c.items(a, 'bag')[0].id;
  const before = dumpAll(c.db);
  for (const opts of [{ pity: { math: 2 ** 48 } }, { need: { math: 2 ** 47, cse: 2 ** 47 } },
    { need: { math: MAX_WEIGHT_TOTAL, cse: 1 } }]) {
    let r;
    assert.doesNotThrow(() => { r = c.econ.openContainer(a, chest, opts); }, JSON.stringify(opts));
    assert.deepEqual(r, { ok: false, code: 'bad_args' }, JSON.stringify(opts));
  }
  assert.equal(dumpAll(c.db), before);
  const ok = c.econ.openContainer(a, chest, { need: { math: MAX_WEIGHT_TOTAL - 1, cse: 1 }, pity: { nres: 3 } });
  assert.equal(ok.ok, true);
  assert.ok(ok.opened.some((d) => d.kind === 'book.nres'), 'pity still decides the first book');
  c.clean();
});
