// Companion pets, server side (docs/designs/pets.md sections 3-5): the pet_* schema guard, XP and daily caps, drop
// caps on the dedicated pet RNG, the economy hooks, merge and forget, the admin helpers, and the wire (pet_cfg, the
// actions, idempotent replay, rate limits, pet_near with the block list). Real YEAR and economy stores on in-memory
// databases throughout; the hub is a small stand-in with the real YEAR and economy modules attached to it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { openYearStore } from '../year/store.js';
import { openEconStore } from '../econ/store.js';
import { attachYear } from '../year/index.js';
import { loadYearCampus } from '../year/campus.js';
import { attachEcon } from '../econ/index.js';
import { adjust } from '../econ/admin.js';
import { slotCount } from '../../shared/econ.js';
import {
  PET_DAILY_WALK_MAX_MIN, PET_DAILY_XP_CAP, PET_MAX_XP, PET_XP_SOURCES, PET_XP_TABLE, petLevelOfXp,
} from '../../shared/pets.js';
import { PET_SCHEMA_ID, PET_SCHEMA_OBJECTS, PetSchemaError, openPetStore, petSchemaStatus } from './store.js';
import { clearPetName, grantPet, hasPetTables, petSchema } from './admin.js';
import { RENAME_COOLDOWN_MS, attachPets, isPetsEnabled } from './index.js';

const T0 = 1_765_000_000_000; // a fixed instant; Reno days below are counted from it
const DAY = 86_400_000;

/** A pet RNG that answers from a script (then `rest`), counting its calls. */
function scriptRng(script = [], rest = 9999) {
  const f = (n) => { f.calls++; assert.equal(n, 10000); return script.length ? script.shift() : rest; };
  f.calls = 0;
  return f;
}

/** Real YEAR + economy + pet stores on one in-memory database, with the pet hooks set on the economy. */
function stores({ petRng = scriptRng(), hooks = true } = {}) {
  let clock = T0;
  const now = () => clock;
  const year = openYearStore({ file: ':memory:', now });
  const econ = openEconStore({ yearStore: year, now, rng: (n) => Math.floor(n / 2) });
  const events = { xp: [], level: [], state: [] };
  const pet = openPetStore({ yearStore: year, now, petRng });
  const h = pet.buildEconHooks({
    onXpResult: (id, r) => events.xp.push({ id, ...r }),
    onLevelUp: (id, r) => events.level.push({ id, ...r }),
    onStateChanged: (id, why) => events.state.push({ id, why }),
  });
  if (hooks) econ.setPetHooks(h);
  const ctx = {
    year, econ, pet, db: year.db, hooks: h, events, now, petRng,
    advance(ms) { clock += ms; },
    at(t) { clock = t; },
    acct: (pid) => Number(year.account(pid).id),
    guest: (tok) => Number(year.createGuest(tok).id),
    /** One bound pet seal through the economy's admin grant. -> its item id */
    seal(holder, kind = 'pet.wolf-pup', { bound = true } = {}) {
      const r = bound
        ? econ.petAdminGrant(holder, kind, 'test')
        : econ.grant(holder, kind, 1, { ledgerKind: 'admin', system: true, note: 'test' });
      assert.equal(r.ok, true, JSON.stringify(r));
      return Number(year.db.prepare('SELECT id FROM econ_items WHERE holder = ? AND kind = ? ORDER BY id DESC LIMIT 1').get(holder, kind).id);
    },
    summon(holder, kind = 'pet.wolf-pup') { year.tx(() => pet.setActiveInTx(holder, kind, clock)); },
    award(holder, n, o = {}) { return year.tx(() => pet.awardXpInTx(holder, n, { at: clock, ...o })); },
    xp: (holder, kind = 'pet.wolf-pup') => pet.ownedRow(holder, kind)?.xp ?? null,
    daily: (holder) => pet.dailyOf(holder, clock),
    clean() {
      assert.deepEqual(econ.checkInvariants(), [], 'economy invariants');
      assert.deepEqual(pet.checkPetInvariants(), [], 'pet invariants');
    },
    items: (holder, kind) => year.db.prepare('SELECT * FROM econ_items WHERE holder = ? AND kind = ? ORDER BY id').all(holder, kind),
  };
  return ctx;
}

// ---- 1. schema guard ----------------------------------------------------------------------------------------------

test('schema: none creates pets-1, an exact match opens, anything else is refused with nothing written', () => {
  const year = openYearStore({ file: ':memory:', now: () => T0 });
  assert.equal(petSchemaStatus(year.db).state, 'none');
  const p = openPetStore({ yearStore: year });
  assert.equal(p.schemaId, PET_SCHEMA_ID);
  assert.deepEqual(petSchemaStatus(year.db), { state: 'ok' });
  assert.deepEqual(PET_SCHEMA_OBJECTS, ['table:pet_active', 'table:pet_daily', 'table:pet_meta', 'table:pet_owned']);
  assert.equal(year.db.prepare("SELECT v FROM pet_meta WHERE k = 'schema_id'").get().v, 'pets-1');
  // reopening an exact match writes nothing and works
  const before = year.db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE 'pet%'").get().n;
  openPetStore({ yearStore: year });
  assert.equal(year.db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE 'pet%'").get().n, before);
  assert.equal(hasPetTables(year.db), true);
  assert.equal(petSchema(year.db).state, 'ok');
  // no level column anywhere: level is derived from xp only
  assert.equal(year.db.prepare("SELECT COUNT(*) AS n FROM pragma_table_info('pet_owned') WHERE name = 'level'").get().n, 0);

  // an extra pet_ object
  const y2 = openYearStore({ file: ':memory:', now: () => T0 });
  y2.db.exec('CREATE TABLE pet_extra (x INTEGER)');
  assert.throws(() => openPetStore({ yearStore: y2 }), PetSchemaError);
  assert.equal(y2.db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE 'pet%'").get().n, 1, 'nothing written');
  assert.equal(hasPetTables(y2.db), false);

  // drifted SQL of one table
  const y3 = openYearStore({ file: ':memory:', now: () => T0 });
  openPetStore({ yearStore: y3 });
  y3.db.exec('DROP TABLE pet_daily');
  y3.db.exec('CREATE TABLE pet_daily (holder INTEGER NOT NULL, day_key TEXT NOT NULL, PRIMARY KEY (holder, day_key)) WITHOUT ROWID');
  assert.throws(() => openPetStore({ yearStore: y3 }), /pet_daily differs/);

  // an index on a pet table, and a wrong marker
  const y4 = openYearStore({ file: ':memory:', now: () => T0 });
  openPetStore({ yearStore: y4 });
  y4.db.exec('CREATE INDEX pet_owned_xp ON pet_owned(xp)');
  assert.throws(() => openPetStore({ yearStore: y4 }), PetSchemaError);
  const y5 = openYearStore({ file: ':memory:', now: () => T0 });
  openPetStore({ yearStore: y5 });
  y5.db.prepare("UPDATE pet_meta SET v = 'pets-0' WHERE k = 'schema_id'").run();
  assert.throws(() => openPetStore({ yearStore: y5 }), /schema_id pets-0/);
});

// ---- 2. XP, levels and daily caps -----------------------------------------------------------------------------------

test('xp: 300 per Reno day, walking 30 minutes a day, Lv 10 at 2920, one level-up per crossing', () => {
  const c = stores();
  const h = c.acct('xp-1');
  assert.deepEqual(c.award(h, 50), { gained: 0, leveledUp: false }, 'no active pet: nothing');
  c.seal(h);
  c.summon(h);
  let r = c.award(h, 59);
  assert.equal(r.gained, 59); assert.equal(r.leveledUp, false); assert.equal(r.level, 1);
  r = c.award(h, 1);
  assert.equal(r.leveledUp, true); assert.equal(r.oldLevel, 1); assert.equal(r.level, 2);
  assert.equal(r.wbBonus, 1); assert.equal(r.xpBonusPct, 2); assert.equal(r.name, 'Wolf Pup');
  r = c.award(h, 1);
  assert.equal(r.leveledUp, false, 'no second level-up for the same crossing');
  r = c.award(h, 500);
  assert.equal(r.gained, PET_DAILY_XP_CAP - 61, 'capped to the day');
  assert.equal(c.daily(h).xpEarned, PET_DAILY_XP_CAP);
  assert.deepEqual(c.award(h, 5), { gained: 0, leveledUp: false });
  assert.equal(c.xp(h), PET_DAILY_XP_CAP);

  // the next Reno day: walking minutes, 30 of them
  c.advance(DAY);
  let walked = 0;
  for (let i = 0; i < PET_DAILY_WALK_MAX_MIN + 5; i++) walked += c.award(h, PET_XP_SOURCES.walkMin, { walkMin: true }).gained;
  assert.equal(walked, PET_DAILY_WALK_MAX_MIN * PET_XP_SOURCES.walkMin);
  assert.equal(c.daily(h).walkMinutes, PET_DAILY_WALK_MAX_MIN);
  assert.equal(c.award(h, PET_XP_SOURCES.task).gained, PET_XP_SOURCES.task, 'other sources still earn after the walk cap');

  // the max: 2920, never above
  c.advance(DAY);
  c.year.tx(() => c.pet.setMinXpInTx(h, 'pet.wolf-pup', PET_MAX_XP - 20, c.now()));
  r = c.award(h, 100);
  assert.equal(r.gained, 20); assert.equal(r.level, 10); assert.equal(r.leveledUp, true); assert.equal(r.wbBonus, 4);
  assert.deepEqual(c.award(h, 1), { gained: 0, leveledUp: false });
  assert.equal(c.xp(h), PET_MAX_XP);
  assert.equal(c.pet.stateOf(h).active.max, true);
  c.clean();
});

test('xp: a stale active pet (no bound Bag seal) is cleared and earns nothing', () => {
  const c = stores();
  const h = c.acct('stale-1');
  const id = c.seal(h);
  c.summon(h);
  c.award(h, 30);
  // the seal leaves the bag behind the pet store's back (a dismiss-less admin removal)
  c.db.prepare('UPDATE econ_items SET bound = 0 WHERE id = ?').run(id);
  assert.equal(c.pet.peekActive(h).stale, true);
  assert.deepEqual(c.award(h, 30), { gained: 0, leveledUp: false });
  assert.equal(c.pet.validActive(h), null);
  assert.equal(c.db.prepare('SELECT COUNT(*) AS n FROM pet_active').get().n, 0);
  assert.equal(c.xp(h), 30, 'progress kept');
});

// ---- 3. drops ---------------------------------------------------------------------------------------------------------

function chests(c, h, n, opts = {}) {
  const r = c.econ.grant(h, 'chest.book', n, { ledgerKind: 'admin', system: true, ...opts });
  assert.equal(r.ok, true, JSON.stringify(r));
}
const chestIds = (c, h) => c.items(h, 'chest.book').map((r) => Number(r.id));
function openOne(c, h) {
  const id = chestIds(c, h)[0];
  const r = c.econ.openContainer(h, id);
  assert.equal(r.ok, true, JSON.stringify(r));
  return r;
}

test('drops: only the first 3 Book Chests of a Reno day roll, on the pet RNG only', () => {
  const rng = scriptRng([], 9999); // never a drop
  const c = stores({ petRng: rng });
  const h = c.acct('drop-1');
  chests(c, h, 6);
  for (let i = 0; i < 5; i++) openOne(c, h);
  assert.equal(rng.calls, 3, 'three rolls, then none');
  assert.equal(c.daily(h).chestRolls, 3);
  assert.equal(c.daily(h).dropsToday, 0);
  c.advance(DAY);
  openOne(c, h);
  assert.equal(rng.calls, 4, 'a new Reno day rolls again');
  c.clean();
});

test('drops: at most one pet drop per Reno day across chests and course passes; bind_contents binds the drop', () => {
  const rng = scriptRng([], 0); // every roll is a Bighorn Lamb
  const c = stores({ petRng: rng });
  const h = c.acct('drop-2');
  chests(c, h, 3);
  const r = openOne(c, h);
  assert.ok(r.opened.some((o) => o.kind === 'pet.bighorn-lamb' && o.qty === 1), JSON.stringify(r.opened));
  assert.equal(c.items(h, 'pet.bighorn-lamb').length, 1);
  assert.equal(Number(c.items(h, 'pet.bighorn-lamb')[0].bound), 0, 'a plain chest drops a sealed pet');
  const led = c.db.prepare("SELECT note, qty_delta FROM econ_ledger WHERE holder = ? AND kind = 'pet_drop'").all(h);
  assert.deepEqual(led.map((x) => ({ ...x })), [{ note: 'chest', qty_delta: 1 }]);
  openOne(c, h);
  assert.equal(rng.calls, 1, 'no roll once a pet dropped that day');
  // a course pass the same day: no roll either
  let course = c.year.tx(() => c.hooks.onCourseRewardInTx(h, { courseId: 'math-101', at: c.now(), grantPetDrop: () => assert.fail('no drop today') }));
  assert.equal(course.drop, null);
  assert.equal(rng.calls, 1);
  assert.equal(c.daily(h).dropsToday, 1);

  // next day: a course drop first, then no chest drop
  c.advance(DAY);
  const granted = [];
  course = c.year.tx(() => c.hooks.onCourseRewardInTx(h, { courseId: 'math-101', at: c.now(), grantPetDrop: (k, b, note) => { granted.push({ k, b, note }); return true; } }));
  assert.equal(course.drop, 'pet.bighorn-lamb');
  assert.deepEqual(granted, [{ k: 'pet.bighorn-lamb', b: 0, note: 'course:math-101' }]);
  openOne(c, h);
  assert.equal(c.daily(h).chestRolls, 0, 'no chest roll after the day drop');
  assert.equal(c.items(h, 'pet.bighorn-lamb').length, 1);

  // a merged guest's chest (bind_contents) binds what it drops
  c.advance(DAY);
  const g = c.acct('drop-3');
  chests(c, g, 1, { bindContents: true });
  openOne(c, g);
  const lamb = c.items(g, 'pet.bighorn-lamb');
  assert.equal(lamb.length, 1);
  assert.equal(Number(lamb[0].bound), 1);
  c.clean();
});

test('drops: the economy rng stream is not touched by pet rolls (same chest contents with and without pets)', () => {
  const contents = (withPets) => {
    let clock = T0;
    const year = openYearStore({ file: ':memory:', now: () => clock });
    let econCalls = 0;
    const econ = openEconStore({ yearStore: year, now: () => clock, rng: (n) => { econCalls++; return (econCalls * 7919) % n; } });
    if (withPets) {
      const pet = openPetStore({ yearStore: year, now: () => clock, petRng: scriptRng([], 9999) });
      econ.setPetHooks(pet.buildEconHooks());
    }
    const h = Number(year.account('rng-1').id);
    econ.grant(h, 'chest.book', 4, { ledgerKind: 'admin', system: true });
    const out = [];
    for (let i = 0; i < 4; i++) {
      const id = Number(year.db.prepare("SELECT id FROM econ_items WHERE holder = ? AND kind = 'chest.book' LIMIT 1").get(h).id);
      out.push(econ.openContainer(h, id).opened.filter((o) => !o.kind.startsWith('pet.')));
    }
    return { out, econCalls };
  };
  assert.deepEqual(contents(true), contents(false));
});

// ---- hooks: tasks, lessons, books, failures --------------------------------------------------------------------------

test('hooks: task claim pays WB + study XP only when paid, pet XP on every claim; lessons get +L% (min 1)', () => {
  const c = stores();
  const h = c.acct('hook-1');
  const none = c.year.tx(() => c.hooks.onTaskClaimInTx(h, { seq: 1, dayKey: 'd', paid: true, at: c.now(), creditBonus: () => assert.fail(), grantDeed: () => assert.fail() }));
  assert.deepEqual(none, { petSilver: 0, petXp: 0, petGain: 0 }, 'no active pet: nothing');
  c.seal(h);
  c.summon(h);
  const credits = [];
  const deeds = [];
  const creditBonus = (wb, note) => { credits.push({ wb, note }); return wb; };
  const grantDeed = (key, xp) => { deeds.push({ key, xp }); return { granted: true, xp }; };
  let r = c.year.tx(() => c.hooks.onTaskClaimInTx(h, { seq: 7, dayKey: '2025-12-05', paid: true, at: c.now(), creditBonus, grantDeed }));
  assert.deepEqual(r, { petSilver: 1, petXp: 1, petGain: PET_XP_SOURCES.task });
  assert.deepEqual(credits, [{ wb: 1, note: '2025-12-05#7 pet.wolf-pup lv1' }]);
  assert.deepEqual(deeds, [{ key: `p:t:${h}:7`, xp: 1 }]);
  r = c.year.tx(() => c.hooks.onTaskClaimInTx(h, { seq: 8, dayKey: '2025-12-05', paid: false, at: c.now(), creditBonus, grantDeed }));
  assert.deepEqual(r, { petSilver: 0, petXp: 0, petGain: PET_XP_SOURCES.task }, 'an unpaid claim: pet XP only');
  assert.equal(credits.length, 1);

  // Lv 10: +4 WB, +2 XP on a 20 XP task; +3 on a 25 XP lesson
  c.year.tx(() => c.pet.setMinXpInTx(h, 'pet.wolf-pup', PET_MAX_XP, c.now()));
  r = c.year.tx(() => c.hooks.onTaskClaimInTx(h, { seq: 9, dayKey: '2025-12-05', paid: true, at: c.now(), creditBonus: () => 0, grantDeed }));
  assert.equal(r.petSilver, 0, 'a wallet at its cap: the bonus skips cleanly');
  assert.equal(r.petXp, 2);
  r = c.year.tx(() => c.hooks.onCourseSessionInTx(h, { courseId: 'math-101', sessionN: 3, baseXp: 25, at: c.now(), grantDeed }));
  assert.equal(r.petXp, 3);
  assert.deepEqual(deeds.at(-1), { key: `p:c:${h}:math-101:3`, xp: 3 });
  assert.equal(r.petGain, 0, 'a Lv 10 pet earns no more XP');

  // a book read: +10
  const h2 = c.acct('hook-2');
  c.seal(h2);
  c.summon(h2);
  assert.equal(c.year.tx(() => c.hooks.onBookReadInTx(h2, { kind: 'book.cse', at: c.now() })).petGain, PET_XP_SOURCES.book);
  assert.equal(c.year.tx(() => c.hooks.onCourseRewardInTx(h2, { courseId: 'x', at: c.now() })).petGain, PET_XP_SOURCES.course);
  assert.equal(c.xp(h2), PET_XP_SOURCES.book + PET_XP_SOURCES.course);
});

test('hooks: a failing hook is logged and skipped, rolls back only its own writes, and never aborts the transaction', () => {
  const c = stores();
  const h = c.acct('fail-1');
  c.seal(h);
  c.summon(h);
  const r = c.year.tx(() => {
    c.db.prepare("INSERT INTO econ_meta (k, v) VALUES ('outer_write', '1')").run();
    const x = c.hooks.onTaskClaimInTx(h, { seq: 1, dayKey: 'd', paid: true, at: c.now(), creditBonus: () => 1, grantDeed: () => { throw new Error('deed table gone'); } });
    return x;
  });
  assert.deepEqual(r, { petSilver: 0, petXp: 0, petGain: 0 });
  assert.equal(c.db.prepare("SELECT v FROM econ_meta WHERE k = 'outer_write'").get().v, '1', 'the surrounding write committed');
  assert.equal(c.xp(h), 0, 'no pet XP from the failed hook');
  // a refused drop grant rolls back the roll counters too
  const rng = scriptRng([], 0);
  const c2 = stores({ petRng: rng });
  const g = c2.acct('fail-2');
  c2.year.tx(() => c2.hooks.onCourseRewardInTx(g, { courseId: 'm', at: c2.now(), grantPetDrop: () => false }));
  assert.equal(c2.daily(g).dropsToday, 0);
});

// ---- 4. destroy rule ------------------------------------------------------------------------------------------------

test('destroy: the only bound seal of the summoned pet is refused; after dismiss it goes and progress stays', () => {
  const c = stores();
  const h = c.acct('destroy-1');
  const id = c.seal(h);
  c.summon(h);
  c.award(h, 200);
  assert.deepEqual(c.econ.destroy(h, id, 1), { ok: false, code: 'pet_active' });
  // a second bound seal of the same species: one may go while summoned
  const id2 = c.seal(h);
  assert.equal(c.econ.destroy(h, id2, 1).ok, true);
  assert.equal(c.pet.stateOf(h).active.kind, 'pet.wolf-pup');
  c.year.tx(() => c.pet.clearActiveInTx(h));
  assert.equal(c.econ.destroy(h, id, 1).ok, true);
  assert.equal(c.xp(h), 200, 'pet_owned survives the last seal');
  assert.equal(c.pet.stateOf(h).owned['pet.wolf-pup'].level, petLevelOfXp(200).level);
  // re-acquired: the progress is back
  c.seal(h);
  c.summon(h);
  assert.equal(c.pet.stateOf(h).active.xp, 200);
  c.clean();
});

// ---- 6. merge and forget ----------------------------------------------------------------------------------------------

test('merge (store): daily counters take MAX, carried rosters keep MAX(xp) and the account name, active adopted only with a seal', () => {
  const c = stores();
  const g = c.guest('tok-g1');
  const a = c.acct('merge-1');
  c.seal(g); c.summon(g); c.award(g, 200);
  c.seal(a); c.summon(a); c.award(a, 150);
  c.year.tx(() => { c.pet.setNameInTx(g, 'pet.wolf-pup', 'Guesty', c.now()); });
  c.seal(g, 'pet.jackrabbit');
  c.year.tx(() => { c.pet.ensureOwnedInTx(g, 'pet.jackrabbit', c.now()); c.pet.setNameInTx(g, 'pet.jackrabbit', 'Hops', c.now()); });
  c.year.tx(() => c.pet.mergeInTx(g, a, { carried: true, at: c.now() }));
  assert.equal(c.daily(a).xpEarned, 200, 'MAX, not 350');
  assert.equal(c.xp(a), 200);
  assert.equal(c.pet.ownedRow(a, 'pet.wolf-pup').name, 'Guesty', 'the account had no name: the guest one is kept');
  assert.equal(c.pet.ownedRow(a, 'pet.jackrabbit').name, 'Hops');
  assert.equal(c.pet.stateOf(a).active.kind, 'pet.wolf-pup', 'the account keeps its own valid active pet');
  for (const t of ['pet_owned', 'pet_active', 'pet_daily']) assert.equal(c.db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE holder = ?`).get(g).n, 0);

  // the account has no active pet: the guest's is adopted only when the account holds a bound seal of it
  const g2 = c.guest('tok-g2');
  const a2 = c.acct('merge-2');
  c.seal(g2, 'pet.sage-grouse'); c.summon(g2, 'pet.sage-grouse');
  c.year.tx(() => c.pet.mergeInTx(g2, a2, { carried: true, at: c.now() }));
  assert.equal(c.pet.stateOf(a2).active, null, 'no seal on the account (the test moves no items): not adopted');
  const g3 = c.guest('tok-g3');
  c.seal(g3, 'pet.sage-grouse'); c.summon(g3, 'pet.sage-grouse');
  c.seal(a2, 'pet.sage-grouse');
  c.year.tx(() => c.pet.mergeInTx(g3, a2, { carried: true, at: c.now() }));
  assert.equal(c.pet.stateOf(a2).active.kind, 'pet.sage-grouse');

  // not carried: the guest's roster is dropped, its daily counters still merge
  const g4 = c.guest('tok-g4');
  const a4 = c.acct('merge-4');
  c.seal(g4); c.summon(g4); c.award(g4, 90);
  c.year.tx(() => c.pet.mergeInTx(g4, a4, { carried: false, at: c.now() }));
  assert.equal(c.pet.ownedRow(a4, 'pet.wolf-pup'), null);
  assert.equal(c.daily(a4).xpEarned, 90);
  assert.equal(c.db.prepare('SELECT COUNT(*) AS n FROM pet_owned WHERE holder = ?').get(g4).n, 0);
});

test('merge (economy): the real guest-to-account merge carries the pet seal bound and the pet adopted; forget deletes every pet row', () => {
  const c = stores();
  const g = c.guest('tok-real');
  const a = c.acct('real-1');
  c.seal(g); c.summon(g); c.award(g, 120);
  const r = c.year.tx(() => {
    c.db.prepare('UPDATE holders SET merged_into = ?, merged_at = ? WHERE id = ?').run(a, c.now(), g);
    return c.econ.mergeInTx(g, a, c.now());
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(c.items(a, 'pet.wolf-pup').length, 1);
  assert.equal(Number(c.items(a, 'pet.wolf-pup')[0].bound), 1);
  const st = c.pet.stateOf(a);
  assert.equal(st.active?.kind, 'pet.wolf-pup');
  assert.equal(st.active.xp, 120);
  assert.equal(st.dailyXp, 120);
  for (const t of ['pet_owned', 'pet_active', 'pet_daily']) assert.equal(c.db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE holder = ?`).get(g).n, 0);
  c.clean();

  // forget: the pet rows go with the economy rows
  c.year.tx(() => c.pet.forgetInTx(a));
  for (const t of ['pet_owned', 'pet_active', 'pet_daily']) assert.equal(c.db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE holder = ?`).get(a).n, 0);
  const b = c.acct('real-2');
  c.seal(b); c.summon(b); c.award(b, 10);
  c.year.tx(() => c.hooks.onForgetInTx(b));
  assert.equal(c.db.prepare('SELECT COUNT(*) AS n FROM pet_owned WHERE holder = ?').get(b).n, 0);
});

test('sweep: rows of gone holders go, never on a database with no holders', () => {
  const c = stores();
  c.db.prepare('INSERT INTO pet_owned (holder, kind, name, xp, created_at, updated_at) VALUES (999, ?, \'\', 0, 0, 0)').run('pet.raven');
  assert.equal(c.pet.checkPetInvariants().some((p) => p.code === 'pet_holder_gone'), true);
  assert.equal(c.pet.sweepOrphans(), 0, 'no holders at all: nothing swept');
  c.acct('sweep-1');
  assert.equal(c.pet.sweepOrphans(), 1);
  assert.deepEqual(c.pet.checkPetInvariants(), []);
});

// ---- 7. admin ---------------------------------------------------------------------------------------------------------

test('admin: grantPet at Lv 1 and Lv 7 writes admin ledger rows, raises XP, keeps both invariant sets clean; clearPetName', () => {
  const c = stores();
  const h = c.acct('admin-1');
  let r = grantPet(c.year, c.econ, c.pet, h, { kind: 'pet.raven', level: 1, reason: 'support' }, c.now());
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.level, 1); assert.equal(r.xp, 0); assert.equal(r.invariantsClean, true);
  r = grantPet(c.year, c.econ, c.pet, h, { kind: 'pet.tahoe-trout', level: 7 }, c.now());
  assert.equal(r.ok, true);
  assert.equal(r.xp, PET_XP_TABLE[7]);
  assert.equal(r.level, 7);
  assert.equal(r.invariantsClean, true);
  const rows = c.db.prepare("SELECT item_kind, qty_delta, note FROM econ_ledger WHERE holder = ? AND kind = 'admin' ORDER BY id").all(h).map((x) => ({ ...x }));
  assert.deepEqual(rows, [
    { item_kind: 'pet.raven', qty_delta: 1, note: 'support' },
    { item_kind: 'pet.tahoe-trout', qty_delta: 1, note: 'pets grant pet.tahoe-trout lv7' },
  ]);
  assert.equal(c.items(h, 'pet.tahoe-trout').every((i) => Number(i.bound) === 1), true);
  // a lower level never lowers XP
  r = grantPet(c.year, c.econ, c.pet, h, { kind: 'pet.tahoe-trout', level: 2 }, c.now());
  assert.equal(r.xp, PET_XP_TABLE[7]);
  // refusals write nothing
  assert.equal(grantPet(c.year, c.econ, c.pet, h, { kind: 'pet.dragon' }).code, 'bad_kind');
  assert.equal(grantPet(c.year, c.econ, c.pet, h, { kind: 'pet.raven', level: 11 }).code, 'bad_level');
  assert.equal(grantPet(c.year, c.econ, c.pet, 0, { kind: 'pet.raven' }).code, 'bad_args');
  c.clean();

  c.year.tx(() => c.pet.setNameInTx(h, 'pet.raven', 'Edgar', c.now()));
  assert.deepEqual(clearPetName(c.year, c.pet, h, { kind: 'pet.raven' }, c.now()), { ok: true, kind: 'pet.raven', cleared: true });
  assert.equal(c.pet.ownedRow(h, 'pet.raven').name, '');
  assert.equal(clearPetName(c.year, c.pet, h, { kind: 'pet.wolf-pup' }).code, 'not_owned');
});

test('admin: grantPet refuses while a merge is pending, writing nothing', () => {
  const c = stores();
  const g = c.guest('tok-pending');
  const a = c.acct('pending-1');
  // YEAR merged the guest while the economy was off: the merge is owed (econ_merged has no row for it)
  c.db.prepare('UPDATE holders SET merged_into = ?, merged_at = ? WHERE id = ?').run(a, c.now(), g);
  assert.ok(c.econ.pendingMerges().length > 0);
  const before = c.db.prepare('SELECT COUNT(*) AS n FROM econ_ledger').get().n;
  assert.deepEqual(grantPet(c.year, c.econ, c.pet, a, { kind: 'pet.raven' }), { ok: false, code: 'pending_merges' });
  assert.equal(c.db.prepare('SELECT COUNT(*) AS n FROM econ_ledger').get().n, before);
  assert.equal(c.pet.ownedRow(a, 'pet.raven'), null);
});

// ---- the wire: real YEAR and economy modules behind a small hub -----------------------------------------------------

const campus = loadYearCampus();

function chatStub() {
  const blocks = new Set();
  return {
    blocks,
    accountStatus: () => 'live', deletedPids: () => [], activeSanction: () => null,
    q: { blockHas: { get: (owner, target) => (blocks.has(`${owner}>${target}`) ? { x: 1 } : undefined) }, blockList: { all: () => [] } },
    close() {},
  };
}

function world({ env = { PETS_ENABLED: '1' }, petRng = scriptRng(), pets = true } = {}) {
  const joins = new Set();
  const ticks = new Set();
  const logs = [];
  let t = T0;
  const hub = {
    conns: new Map(), bots: new Map(), stats: { msgsIn: 0, bytesIn: 0 }, now: () => t,
    auth: { canStudy: () => true, onChange: () => () => {}, hasUnrWelcomePending: () => false, redeemUnrWelcome: () => false },
    log: (ev, data) => logs.push({ ev, ...data }),
    onJoin(fn) { joins.add(fn); return () => joins.delete(fn); },
    onTick(fn) { ticks.add(fn); return () => ticks.delete(fn); },
    send(conn, msg) { conn.inbox.push(JSON.parse(JSON.stringify(msg))); return true; }, broadcast() {}, setLook() {},
    entity(id) { return hub.conns.get(id) || hub.bots.get(id) || null; }, isAmbient: () => false,
  };
  const y = attachYear(hub, { YEAR_ENABLED: '1', NO_DAILY_CAP: '1' }, { force: true, dbFile: ':memory:', campus, now: () => t });
  const chat = chatStub();
  const e = attachEcon(hub, { ECON_MARKET: '0', ECON_ENABLED: '1', ECON_BOOK_GATE: '0' }, { chatStore: chat, now: () => t, heldRetryMs: 1e9 });
  let stall = true;
  e.atPetStall = () => stall; // the on-foot place test needs a walked position; the stall answer is the test's
  const p = pets ? attachPets(hub, env, { now: () => t, petRng, chatStore: chat }) : null;
  let n = 0;
  const w = {
    hub, y, e, p, chat, logs, db: y.store.db,
    get t() { return t; },
    set stall(v) { stall = v; },
    pass(ms) { t += ms; for (const fn of [...ticks]) fn(t); },
    holder: (pid) => Number(y.store.account(pid).id),
    pay(pid, silver) { const r = adjust(y.store, e.store, w.holder(pid), { silver }, 'test'); assert.equal(r.ok, true, JSON.stringify(r)); },
    wb: (pid) => Number(e.store.stateOf(w.holder(pid)).silver),
    items: (pid, kind) => w.db.prepare('SELECT * FROM econ_items WHERE holder = ? AND kind = ? ORDER BY id').all(w.holder(pid), kind),
    tab(pid, id = `tab-${++n}`) {
      const ws = new EventEmitter(); ws.readyState = 1;
      const hubSaw = [];
      const c = {
        id, ws, inbox: [], hubSaw, account: pid ? { pid, displayName: pid } : null, name: pid || 'guest', meta: {}, phase: 'live',
        ready: true, level: 1, mv: {}, pos: { x: 0, y: 0, z: 0 }, buckets: { '*': { take: () => true } }, known: new Set(),
        onMsg(data) { hubSaw.push(String(data)); },
      };
      ws.on('message', c.onMsg); hub.conns.set(c.id, c); for (const fn of [...joins]) fn(c);
      c.frame = (m) => ws.emit('message', Buffer.from(typeof m === 'string' ? m : JSON.stringify(m)), false);
      c.act = (m) => { t += 300; c.frame(m); };
      c.of = (type) => c.inbox.filter((m) => m.t === type);
      c.last = (type) => c.of(type).at(-1);
      c.result = (req) => c.of('pet_result').filter((m) => m.req === req).at(-1);
      c.frame({ t: 'year_hello' });
      c.frame({ t: 'econ_hello' });
      return c;
    },
    close(c) { c.ws.readyState = 3; hub.conns.delete(c.id); c.ws.emit('close'); },
    end() { p?.close(); e.close(); y.close(); },
  };
  return w;
}

let reqN = 0;
const rid = () => `req-${String(++reqN).padStart(6, '0')}`;
const settle = () => new Promise((r) => setImmediate(r));

test('wire: off by default; pet_cfg on join; unknown pet_* answered here and never passed to the hub', () => {
  assert.equal(isPetsEnabled({}), false);
  assert.equal(isPetsEnabled({ PETS_ENABLED: '1' }), true);
  const off = world({ env: {} });
  try {
    assert.equal(off.p.on, false);
    const c = off.tab('off-1');
    assert.equal(c.of('pet_cfg').length, 0, 'a pets-off server says nothing');
    assert.equal(off.db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE 'pet\\_%' ESCAPE '\\'").get().n, 0, 'no tables');
  } finally { off.end(); }

  const w = world();
  try {
    assert.equal(w.p.on, true);
    assert.equal(w.hub.pets, w.p);
    const c = w.tab('wire-1');
    assert.deepEqual(c.of('pet_cfg'), [{ t: 'pet_cfg', on: true, v: 1 }]);
    c.act({ t: 'pet_explode', req: 'abcdefgh1' });
    assert.deepEqual(c.last('pet_result'), { t: 'pet_result', req: 'abcdefgh1', ok: false, code: 'bad_args' });
    c.act({ t: 'pet_hello', pad: 'x'.repeat(600) });
    assert.equal(c.hubSaw.filter((s) => s.includes('"pet_')).length, 0, 'no pet_* frame reached the hub');
    c.act({ t: 'pet_hello' });
    const st = c.last('pet_state');
    assert.equal(st.ok, true);
    assert.deepEqual({ active: st.active, owned: st.owned, dailyXp: st.dailyXp, dailyCap: st.dailyCap, atStall: st.atStall },
      { active: null, owned: {}, dailyXp: 0, dailyCap: PET_DAILY_XP_CAP, atStall: true });
    // a frame over 512 bytes
    c.act({ t: 'pet_dismiss', req: 'abcdefgh2', pad: 'y'.repeat(600) });
    assert.equal(c.result('abcdefgh2').code, 'bad_args');
    // the per-holder rate: burst 8, then refused
    for (let i = 0; i < 12; i++) c.frame({ t: 'pet_dismiss', req: `ratereq-${String(i).padStart(3, '0')}` });
    const codes = c.of('pet_result').filter((m) => m.req?.startsWith('ratereq-')).map((m) => m.ok || m.code);
    assert.ok(codes.includes('rate'), JSON.stringify(codes));
    assert.ok(codes.filter((x) => x === true).length <= 8);
  } finally { w.end(); }
});

test('wire: starter buy at the stall, refusals, and pet_already_owned for a second starter of the species', () => {
  const w = world();
  try {
    const c = w.tab('buy-1');
    c.act({ t: 'pet_hello' });
    let req = rid();
    c.act({ t: 'pet_buy', req, kind: 'pet.raven' });
    assert.equal(c.result(req).code, 'not_for_sale');
    w.stall = false;
    req = rid();
    c.act({ t: 'pet_buy', req, kind: 'pet.wolf-pup' });
    assert.equal(c.result(req).code, 'not_at_place');
    w.stall = true;
    req = rid();
    c.act({ t: 'pet_buy', req, kind: 'pet.wolf-pup' });
    assert.equal(c.result(req).code, 'not_enough_silver');
    w.pay('buy-1', 2000);
    req = rid();
    c.act({ t: 'pet_buy', req, kind: 'pet.wolf-pup' });
    const ok = c.result(req);
    assert.equal(ok.ok, true, JSON.stringify(ok));
    assert.deepEqual({ act: ok.act, kind: ok.kind, price: ok.price, bound: ok.bound }, { act: 'buy', kind: 'pet.wolf-pup', price: 250, bound: true });
    assert.equal(w.wb('buy-1'), 1750);
    const rows = w.items('buy-1', 'pet.wolf-pup');
    assert.equal(rows.length, 1);
    assert.deepEqual({ id: Number(rows[0].id), bound: Number(rows[0].bound), place: rows[0].place }, { id: ok.itemId, bound: 1, place: 'bag' });
    assert.ok(c.last('pet_state').owned['pet.wolf-pup'], 'the roster row is there');
    // replaying the same req changes nothing
    c.act({ t: 'pet_buy', req, kind: 'pet.wolf-pup' });
    assert.equal(c.result(req).ok, true);
    assert.equal(w.wb('buy-1'), 1750);
    req = rid();
    c.act({ t: 'pet_buy', req, kind: 'pet.wolf-pup' });
    assert.equal(c.result(req).code, 'pet_already_owned');
    assert.equal(w.wb('buy-1'), 1750);
    assert.deepEqual(w.e.store.checkInvariants(), []);
    assert.deepEqual(w.p.store.checkPetInvariants(), []);
  } finally { w.end(); }
});

test('wire: bag_full never lands a bought pet in Pending', () => {
  const w = world();
  try {
    const c = w.tab('full-1');
    w.pay('full-1', 5000);
    const h = w.holder('full-1');
    const g = w.e.store.grant(h, 'pet.raven', slotCount(1), { ledgerKind: 'admin', system: true });
    assert.equal(g.ok, true, JSON.stringify(g));
    const req = rid();
    c.act({ t: 'pet_buy', req, kind: 'pet.tahoe-trout' });
    assert.equal(c.result(req).code, 'bag_full');
    assert.equal(w.items('full-1', 'pet.tahoe-trout').length, 0);
    assert.equal(w.wb('full-1'), 5000);
  } finally { w.end(); }
});

test('wire: tradeable unseal needs confirmation, binds and summons; a second sealed copy stays sealed', () => {
  const w = world();
  try {
    const c = w.tab('trout-1');
    c.act({ t: 'pet_hello' });
    w.pay('trout-1', 3000);
    let req = rid();
    c.act({ t: 'pet_buy', req, kind: 'pet.tahoe-trout' });
    const bought = c.result(req);
    assert.equal(bought.ok, true, JSON.stringify(bought));
    assert.equal(bought.bound, false);
    req = rid();
    c.act({ t: 'pet_summon', req, itemId: bought.itemId });
    assert.deepEqual(c.result(req), { t: 'pet_result', req, ok: false, code: 'confirm_unseal', kind: 'pet.tahoe-trout' });
    req = rid();
    c.act({ t: 'pet_summon', req, itemId: bought.itemId, unseal: true });
    assert.deepEqual({ ...c.result(req), t: undefined, req: undefined }, { t: undefined, req: undefined, ok: true, act: 'summon', kind: 'pet.tahoe-trout', unsealed: true });
    assert.equal(Number(w.items('trout-1', 'pet.tahoe-trout')[0].bound), 1);
    assert.equal(c.last('pet_state').active.kind, 'pet.tahoe-trout');
    // a second trout, sealed: unsealing it is refused, it stays tradeable
    req = rid();
    c.act({ t: 'pet_buy', req, kind: 'pet.tahoe-trout' });
    const second = c.result(req);
    req = rid();
    c.act({ t: 'pet_summon', req, itemId: second.itemId, unseal: true });
    assert.equal(c.result(req).code, 'pet_already_owned');
    assert.equal(Number(w.items('trout-1', 'pet.tahoe-trout')[1].bound), 0);
    // someone else's item, or a bad id
    req = rid();
    c.act({ t: 'pet_summon', req, itemId: 999999 });
    assert.equal(c.result(req).code, 'no_item');
    req = rid();
    c.act({ t: 'pet_summon', req, itemId: 'x' });
    assert.equal(c.result(req).code, 'bad_args');
    req = rid();
    c.act({ t: 'pet_summon', req, itemId: bought.itemId, mode: 'flip' });
    assert.equal(c.result(req).code, 'bad_args');
    assert.deepEqual(w.e.store.checkInvariants(), []);
    assert.deepEqual(w.p.store.checkPetInvariants(), []);
  } finally { w.end(); }
});

test('wire: summon toggles, a resent req replays its stored answer without flipping; destroy waits for dismiss', () => {
  const w = world();
  try {
    const c = w.tab('toggle-1');
    c.act({ t: 'pet_hello' });
    w.pay('toggle-1', 1000);
    let req = rid();
    c.act({ t: 'pet_buy', req, kind: 'pet.wolf-pup' });
    const itemId = c.result(req).itemId;
    const summonReq = rid();
    c.act({ t: 'pet_summon', req: summonReq, itemId });
    assert.equal(c.result(summonReq).act, 'summon');
    c.act({ t: 'pet_summon', req: summonReq, itemId }); // a retry of the same request
    assert.equal(c.result(summonReq).act, 'summon', 'replayed, not toggled');
    assert.equal(c.last('pet_state').active.kind, 'pet.wolf-pup');
    // destroy while summoned
    const h = w.holder('toggle-1');
    assert.deepEqual(w.e.store.destroy(h, itemId, 1), { ok: false, code: 'pet_active' });
    // mode summon on an active pet keeps it; toggle dismisses
    req = rid();
    c.act({ t: 'pet_summon', req, itemId, mode: 'summon' });
    assert.equal(c.result(req).act, 'summon');
    req = rid();
    c.act({ t: 'pet_summon', req, itemId });
    assert.equal(c.result(req).act, 'dismiss');
    assert.equal(c.last('pet_state').active, null);
    req = rid();
    c.act({ t: 'pet_dismiss', req });
    assert.equal(c.result(req).ok, true, 'dismiss with nothing out is a no-op');
    assert.equal(w.e.store.destroy(h, itemId, 1).ok, true);
    assert.ok(w.p.store.ownedRow(h, 'pet.wolf-pup'), 'the roster row stays');
  } finally { w.end(); }
});

test('wire: naming 2-16, empty clears, 5 s cooldown, playful names pass, blocked words and impersonation do not', () => {
  const w = world();
  try {
    const c = w.tab('name-1');
    c.act({ t: 'pet_hello' });
    let req = rid();
    c.act({ t: 'pet_rename', req, kind: 'pet.wolf-pup', name: 'Luna' });
    assert.equal(c.result(req).code, 'not_owned');
    w.pay('name-1', 1000);
    req = rid();
    c.act({ t: 'pet_buy', req, kind: 'pet.wolf-pup' });
    const rename = (name) => { const r = rid(); c.act({ t: 'pet_rename', req: r, kind: 'pet.wolf-pup', name }); return c.result(r); };
    const after = (name) => { w.pass(RENAME_COOLDOWN_MS); return rename(name); };
    assert.deepEqual({ ok: rename('Silver Fox').ok, name: c.last('pet_result').name }, { ok: true, name: 'Silver Fox' });
    assert.equal(rename('Luna').code, 'rename_cooldown');
    assert.equal(after('Luna').name, 'Luna');
    assert.equal(c.last('pet_state').owned['pet.wolf-pup'].name, 'Luna');
    for (const [name] of [['L', 'short'], ['Abcdefghijklmnopq', 'long'], ['shit', 'blocked'], ['Nadia', 'npc'], ['Admin', 'reserved'], ['www.x.com', 'chars'], ['775 555 1234', 'chars']]) {
      const r = after(name);
      assert.equal(r.code, 'bad_name', `${name}: ${JSON.stringify(r)}`);
      assert.equal(typeof r.reason, 'string');
    }
    assert.equal(after('Calm Otter 21').ok, true, 'a guest-like animal name is a fine pet name');
    const cleared = after('   ');
    assert.deepEqual({ ok: cleared.ok, name: cleared.name }, { ok: true, name: '' });
    assert.equal(c.last('pet_state').owned['pet.wolf-pup'].name, '');
    req = rid();
    c.act({ t: 'pet_rename', req, kind: 'pet.dragon', name: 'Rex' });
    assert.equal(c.result(req).code, 'bad_args');
  } finally { w.end(); }
});

test('wire: pet_near follows conn.known, hides a blocked owner\'s pet name, and clears on dismiss, holder change and close', async () => {
  const w = world();
  try {
    const a = w.tab('near-a');
    const b = w.tab('near-b');
    a.known.add(b.id);
    b.known.add(a.id);
    a.act({ t: 'pet_hello' });
    b.act({ t: 'pet_hello' });
    w.pay('near-b', 1000);
    let req = rid();
    b.act({ t: 'pet_buy', req, kind: 'pet.wolf-pup' });
    const itemId = b.result(req).itemId;
    req = rid();
    b.act({ t: 'pet_rename', req, kind: 'pet.wolf-pup', name: 'Luna' });
    req = rid();
    b.act({ t: 'pet_summon', req, itemId });
    assert.deepEqual(a.last('pet_near'), { t: 'pet_near', entries: [{ id: b.id, sp: 'wolf-pup', lv: 1, name: 'Luna' }] });
    assert.equal(b.of('pet_near').length, 0, 'the owner is not sent its own pet');
    // a blocks b: a sees the species name only
    w.chat.blocks.add('near-a>near-b');
    w.pass(1000);
    assert.deepEqual(a.last('pet_near').entries, [{ id: b.id, sp: 'wolf-pup', lv: 1, name: 'Wolf Pup' }]);
    w.chat.blocks.clear();
    w.pass(1000);
    assert.equal(a.last('pet_near').entries[0].name, 'Luna');
    // a level-up: the owner gets pet_levelup, the viewer an fx entry
    const h = w.holder('near-b');
    w.y.store.tx(() => w.p.store.setMinXpInTx(h, 'pet.wolf-pup', PET_XP_TABLE[2] - 2, w.t));
    w.p._internals.onFlow(h, { footMetres: 12, at: w.t });
    await settle();
    assert.deepEqual(b.last('pet_levelup'), { t: 'pet_levelup', kind: 'pet.wolf-pup', species: 'wolf-pup', name: 'Luna', level: 2, wbBonus: 1, xpBonusPct: 2 });
    assert.deepEqual(a.last('pet_near').entries, [{ id: b.id, sp: 'wolf-pup', lv: 2, name: 'Luna', fx: true }]);
    assert.equal(b.last('pet_state').active.level, 2);
    // a flight minute (no on-foot metres) earns nothing
    const xp0 = w.p.store.ownedRow(h, 'pet.wolf-pup').xp;
    w.p._internals.onFlow(h, { footMetres: 0, at: w.t });
    assert.equal(w.p.store.ownedRow(h, 'pet.wolf-pup').xp, xp0);
    // out of interest and back
    a.known.delete(b.id);
    w.pass(1000);
    assert.deepEqual(a.last('pet_near').entries, [{ id: b.id, sp: null }]);
    a.known.add(b.id);
    w.pass(1000);
    assert.equal(a.last('pet_near').entries[0].sp, 'wolf-pup');
    // dismiss
    req = rid();
    b.act({ t: 'pet_dismiss', req });
    assert.deepEqual(a.last('pet_near').entries, [{ id: b.id, sp: null }]);
    req = rid();
    b.act({ t: 'pet_summon', req, itemId });
    assert.equal(a.last('pet_near').entries[0].sp, 'wolf-pup');
    // b's socket changes holder (signs in as someone with no pet): a is told sp null
    b.account = { pid: 'near-c', displayName: 'near-c' };
    w.y.store.account('near-c');
    b.frame({ t: 'year_hello' });
    b.frame({ t: 'econ_hello' });
    w.pass(1000);
    assert.deepEqual(a.last('pet_near').entries, [{ id: b.id, sp: null }]);
    assert.equal(b.last('pet_state').active, null);
    // close prunes what was sent about the socket
    w.close(b);
    w.pass(1000);
    assert.equal(w.p._internals.conns.has(b.id), false);
    for (const e of w.p._internals.conns.values()) assert.equal(e.sentNear.has(b.id), false);
  } finally { w.end(); }
});

test('wire: a refused schema keeps pets closed: cfg off, actions pets_off, nothing written', () => {
  const w = world({ pets: false });
  try {
    w.db.exec('CREATE TABLE pet_owned (x INTEGER)');
    const p = attachPets(w.hub, { PETS_ENABLED: '1' }, { now: () => w.t });
    const c = w.tab('refused-1');
    assert.equal(p.on, false);
    assert.equal(p.refused, true);
    assert.deepEqual(c.last('pet_cfg'), { t: 'pet_cfg', on: false, v: 1 });
    const req = rid();
    c.act({ t: 'pet_dismiss', req });
    assert.equal(c.result(req).code, 'pets_off');
    assert.equal(c.hubSaw.filter((s) => s.includes('"pet_')).length, 0);
    p.close();
  } finally { w.end(); }
});

test('wire: a held or missing economy keeps pets closed until it is there', () => {
  const w = world({ pets: false });
  try {
    const econ = w.hub.econ;
    w.hub.econ = null;
    const p = attachPets(w.hub, { PETS_ENABLED: '1' }, { now: () => w.t });
    const c = w.tab('late-1');
    assert.equal(c.last('pet_cfg').on, false);
    w.hub.econ = econ;
    w.pass(5000);
    assert.equal(p.on, true);
    assert.equal(c.last('pet_cfg').on, true);
    w.hub.econHeld = { stop() {} };
    w.pass(5000);
    assert.equal(c.last('pet_cfg').on, false);
    p.close();
  } finally { w.hub.econHeld = null; w.end(); }
});
