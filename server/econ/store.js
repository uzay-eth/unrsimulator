// ECON store (design: docs/designs/econ-books-market.md sections 6, 8, 8.1, 8.2).
// Wallet, grid inventory, class passes, enrolment rows, rolling study-task rows, the append-only ledger, request
// idempotency, invariants, guest merge and forget. All tables live in YEAR's DATA_DIR/year.sqlite: the handle and
// tx() come from openYearStore, so a pass can be used inside the same BEGIN IMMEDIATE that records a YEAR session.
// No network code here; server/econ/index.js and the YEAR hooks call these functions.
//
// Every mutating operation has two forms: fooInTx(...) assumes a transaction is open (YEAR hooks, other ECON code,
// withRequest callbacks) and foo(...) = yearStore.tx(() => fooInTx(...)). Each InTx call runs inside its own SAVEPOINT:
// a refusal ({ ok: false, code } or false) rolls back anything it wrote, so a refusal never leaves a partial change.
import { randomInt } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  BOOKS_PER_COURSE, coursesForCatalog, coursesForDepartment, courseById, renoDayKey, selectNextDepartmentCourse, validDepartmentId,
} from '../../shared/academics.js';
import {
  COUNTER, COURSE_REWARD, ITEMS, MARKET, MAX_ENROLLED, MAX_PAGES, MAX_SILVER, MERGE_SILVER_CAP, PAGE_PRICES, PASS_CAP,
  PENDING_SOFT_CAP, SESSION_CHEST, STARTER_GRANT, TASK_BONUS_PER_DAY, TASK_DWELL_MS, TASK_MIN_GAP_MS, TASK_REWARD,
  WELCOME_SILVER, UNR_WELCOME_SILVER, OPEN_TASKS, LESSON_BOOKS, NEVADAFIT_STARTER_WB, NEVADAFIT_QUEST_ID,
  bookIdFor, bookTargets, canRead, courseBookId, courseBookRefusal, courseChestPlan, defaultBookTarget, firstFreeSlot, itemById,
  listingFee, nextTasks, rollBookChest, rollClothingBox, rollCourseChest, salesTax, slotCount,
  stackSize, storeRack, validMarketKinds, validPrice, validReq,
} from '../../shared/econ.js';
import { GIFT_MAX_WB } from '../../shared/season.js'; // SEASON: the most one Christmas Gift pays
import { UNR_CHEST_ID, isUnrWear, rollUnrChest } from '../../shared/econ-unr.js';
import { PET_MAX_TASK_WB, isPetKind, petShopPriceOf } from '../../shared/pets.js'; // PETS: companion pet seals & bonuses
import { isErrandItem } from '../../shared/econ-errands.js'; // PROF_ERRANDS: bound quest parcels
import {
  ERRAND_PAID_WB_PER_DAY, ERRAND_REQ_PREFIX, ERRAND_WB_PER_ERRAND, validErrandReq,
} from '../../shared/prof-errands.js';
import { CLAW_COST, foodStudyXpBonus, isClawItem } from '../../shared/quadfun.js'; // QUAD_FUN: claw keepsakes, the churro's XP
import { GOLEM_REWARD_ITEM_KINDS, parseGolemRewardNote } from '../../shared/golem.js'; // SNOW GOLEM: defeat rewards
import { FIRST_CLASS_COURSE_ID, booksToPass } from '../../shared/first-class.js'; // FIRST_CLASS: its one course's pass number

export const REQUEST_TTL_MS = 7 * 86400000;
/**
 * A pruned request leaves a tombstone (the id, no result) this long (spec 9): a resend that finds it is refused with
 * `stale_req` and nothing runs. 400 days, the ledger's own horizon; no client holds an unanswered request that long.
 */
export const REQUEST_TOMB_TTL_MS = 400 * 86400000;
/** The schema's bound on econ_passes.n: generous and fixed, so a catalogue change never needs a migration (D6). The
 * real cap is PASS_CAP, enforced in code (canRead, merge). */
export const PASS_SCHEMA_MAX = 100;
/** The schema's bound on econ_progress.books: generous and fixed (the real cap is BOOKS_PER_COURSE, in code). */
export const PROGRESS_SCHEMA_MAX = 1000;
export const IP_TTL_DAYS = 30;
export const MAX_IP_DAYS = 3650;

/** Ledger kinds of spec 8.1. */
export const LEDGER_KINDS = Object.freeze([
  'task_reward', 'chest_open', 'read', 'pass_use', 'list', 'list_fee', 'buy', 'sale', 'sale_tax',
  'counter_sell', 'store_buy', 'page_buy', 'destroy', 'course_reward', 'starter', 'welcome', 'merge_out', 'merge_in',
  'merge_cap', 'merge_drop', 'admin', 'session_chest', 'page_refund', 'unr_welcome',
  'lesson_books', 'progress', 'pass_refund',
  'broom', // the Broom Master's burns (server/broom): written only by spendInTx below
  'season_gift', // SEASON (server/season): the Wolf Bucks of a Christmas Gift, note 'santa <day>'
  'season_buy', // WARDROBE: one seasonal piece bought at the season's stall (docs/designs/wardrobe-christmas.md)
  'unr_chest', // UNR Verification Chest: one bound chest.unr once per UNR-verified account
  'pet_buy', // PETS: companion pet adopted at the Pet Stall (docs/designs/pets.md)
  'pet_drop', // PETS: rare sealed pet dropped from a Book Chest or course completion
  'pet_bonus', // PETS: capped Wolf Bucks bonus on the first 3 paid study tasks per Reno day
  'errand_item', // PROF_ERRANDS (server/errands): one bound quest parcel placed (+1) or taken back (-1)
  'errand_reward', // PROF_ERRANDS: one hand-in's Wolf Bucks stipend and optional bound Skill Book, note '<paidDay>|<day>|<profId>|<slot>'
  'quadfun_claw', // QUAD_FUN (server/quadfun): one claw play, -CLAW_COST WB and +1 bound keepsake, note '<dayKey>#<tryN>|<itemId>'
  'quadfun_food', // QUAD_FUN: one food truck buy, -price WB and nothing else, note 'food:<itemId>'
  'quadfun_tip', // QUAD_FUN: one busker tip, -amount WB and nothing else, note 'tip:<dayKey>'
  'golem_reward', // SNOW GOLEM (server/golem): one defeat's Wolf Bucks / Book Chest / wear drop, note '<dayKey>#<eventId>'
  'quest_reward', // first-10-min starter: NEVADAFIT_STARTER_WB once per player on the first NevadaFIT deed, note NEVADAFIT_QUEST_ID
]);
/** An errand_reward row's note: '<paidDay>|<day>|<profId>|<slot>' (server/errands). */
export const ERRAND_REWARD_NOTE_RE = /^\d{4}-\d{2}-\d{2}\|\d{4}-\d{2}-\d{2}\|hub-prof-[a-z]+\|[0-2]$/;
/** A request id of the errands module: ERRAND_REQ_PREFIX and the client's id (the prefix's ':' is outside REQ_RE). */
const isErrandRequestId = (req) => typeof req === 'string' && req.startsWith(ERRAND_REQ_PREFIX)
  && validErrandReq(req.slice(ERRAND_REQ_PREFIX.length));
/** QUAD_FUN: the ledger kinds quadfunSpendInTx writes; each is a pure Wolf Bucks sink (silver_delta < 0). */
export const QUADFUN_LEDGER_KINDS = Object.freeze(['quadfun_claw', 'quadfun_food', 'quadfun_tip']);
const QUADFUN_LEDGER_SET = new Set(QUADFUN_LEDGER_KINDS);
/** Task bonus XP (spec D2, 9): a paid task_reward row's note is '<dayKey>#<seq> <deedKey>'; YEAR's deed for it. */
const LEDGER_KIND_SET = new Set(LEDGER_KINDS);

// The released ECON schema (spec 8). ECON was never on main or in a release before it, so there is no upgrade chain.
// Pre-release builds wrote econ_meta('schema_version') values 1, 2 and 3 (commit d5f2de72 wrote 1 with another table
// set), so a version number cannot tell the released schema apart: it is identified by a marker no pre-release build
// ever wrote, econ_meta('schema_id') = ECON_SCHEMA_ID, AND by its exact objects: every sqlite_master row named econ_* or
// on an econ_* table (any type: table, index, view, trigger), each with exactly the SQL a fresh creation stores.
// Anything else is refused at open (EconSchemaError, nothing written) and ECON stays off until an operator drops those
// objects (spec 10). schema_version '1' is written too, for the admin report. PRAGMA user_version belongs to YEAR.
// No ECON object is on a YEAR table: nothing of ECON's can fire or fail inside a YEAR operation.
export const ECON_SCHEMA_VERSION = 1;
export const ECON_SCHEMA_ID = 'econ-released-1';
/** Every econ_* object the released schema has ('type:name'); store.test checks it against a fresh creation. */
export const ECON_SCHEMA_OBJECTS = Object.freeze([
  'index:econ_items_holder', 'index:econ_items_slot', 'index:econ_items_worn', 'index:econ_ledger_buy',
  'index:econ_ledger_holder', 'index:econ_ledger_listing', 'index:econ_listings_open', 'index:econ_listings_seller',
  'index:econ_requests_holder', 'table:econ_course_baseline', 'table:econ_enrol', 'table:econ_grandfather', 'table:econ_guide', 'table:econ_ip', 'table:econ_items',
  'table:econ_launch_starter',
  'table:econ_ledger', 'table:econ_listings', 'table:econ_merged', 'table:econ_meta', 'table:econ_passes', 'table:econ_progress',
  'table:econ_requests', 'table:econ_tasks', 'table:econ_wallet', 'trigger:econ_ledger_no_delete',
  'trigger:econ_ledger_no_update',
]);
/**
 * The objects added to the released schema after it first shipped (books read per course, the first-time guide). They
 * never shipped in any other form, so each has exactly one definition and no upgrade chain: a released database
 * without them gets them at open (in one transaction); one with any other definition of them is refused.
 */
export const ECON_ADDED_OBJECTS = Object.freeze(['table:econ_guide', 'table:econ_progress']);

// Every ECON object of a database: rows of sqlite_master named econ_* or on an econ_* table, of any type, except the
// automatic indexes SQLite makes for a table's own keys (they follow from the table's SQL).
const ECON_OBJECTS_SQL = `SELECT type, name, sql FROM sqlite_master
  WHERE (name GLOB 'econ_*' OR tbl_name GLOB 'econ_*') AND name NOT GLOB 'sqlite_autoindex_*'`;

let releasedSql = null;
/** 'type:name' -> SQL of a fresh creation of the released schema, added objects included (in memory, once). */
function releasedObjects() {
  if (releasedSql) return releasedSql;
  const mem = new DatabaseSync(':memory:');
  try {
    mem.exec(SCHEMA_DDL);
    mem.exec(ADDED_DDL);
    releasedSql = new Map(mem.prepare(ECON_OBJECTS_SQL).all().map((r) => [`${r.type}:${r.name}`, r.sql]));
  } finally { mem.close(); }
  return releasedSql;
}

/**
 * What ECON objects a database has, read only: { state: 'none' } (no ECON object of any type), { state: 'released' }
 * (the marker and exactly the released objects, SQL included; `missing` lists added objects not created yet, which
 * openEconStore creates) or { state: 'refused', found } (anything else; `found` names it for the log line). Only a schema that was read and does not match is refused; a read that
 * fails (SQLITE_BUSY on sqlite_master or on a marker, anything) throws, and the attach holds with its retry.
 */
export function econSchemaStatus(db) {
  const rows = db.prepare(ECON_OBJECTS_SQL).all();
  if (!rows.length) return { state: 'none' };
  const objects = new Map(rows.map((r) => [`${r.type}:${r.name}`, r.sql]));
  let found = 'none';
  if (objects.has('table:econ_meta')) {
    // The table's definition is checked before its columns are read, so an econ_meta without
    // (k, v) is a schema read and found different (refused), never a read error (held, J3).
    if (objects.get('table:econ_meta') !== releasedObjects().get('table:econ_meta')) {
      const cols = new Set(db.prepare('PRAGMA table_info(econ_meta)').all().map((c) => c.name));
      if (!cols.has('k') || !cols.has('v')) return { state: 'refused', found: 'an econ_meta table without (k, v)' };
    }
    const id = db.prepare("SELECT v FROM econ_meta WHERE k = 'schema_id'").get();
    const ver = db.prepare("SELECT v FROM econ_meta WHERE k = 'schema_version'").get();
    found = id ? String(id.v) : ver ? `pre-release (schema_version ${String(ver.v)})` : 'none';
  }
  if (found !== ECON_SCHEMA_ID) return { state: 'refused', found };
  const want = releasedObjects();
  const added = new Set(ECON_ADDED_OBJECTS);
  const missingAdded = [...want.keys()].filter((n) => added.has(n) && !objects.has(n)).sort();
  const missing = [...want.keys()].filter((n) => !added.has(n) && !objects.has(n)).sort();
  const extra = [...objects.keys()].filter((n) => !want.has(n)).sort();
  const changed = [...want.keys()].filter((n) => objects.has(n) && objects.get(n) !== want.get(n)).sort();
  if (!missing.length && !extra.length && !changed.length) {
    return missingAdded.length ? { state: 'released', missing: missingAdded } : { state: 'released' };
  }
  const parts = [];
  if (missing.length) parts.push(`missing [${missing.join(', ')}]`);
  if (extra.length) parts.push(`extra [${extra.join(', ')}]`);
  if (changed.length) parts.push(`changed [${changed.join(', ')}]`);
  return { state: 'refused', found: `${ECON_SCHEMA_ID} with ${parts.join(' and ')}` };
}

/** Thrown by openEconStore when the database has ECON tables that are not the released schema. Nothing was written. */
export class EconSchemaError extends Error {
  constructor(found) {
    super(`ECON schema ${found} found, expected ${ECON_SCHEMA_ID}; ECON stays off`);
    this.name = 'EconSchemaError';
    this.found = found;
    this.expected = ECON_SCHEMA_ID;
  }
}

// Created once, in one transaction, on a database with no ECON tables. ECON launches at the first attach
// that completes, not when its tables are created (a first attach can create them and then fail and hold). The launch
// snapshot below (LAUNCH_SNAPSHOT plus econ_launch_starter and econ_launch_at, launchBody) is taken in the transaction
// that is that attach's last fallible step, so it describes exactly the YEAR data that existed when ECON launched
// (spec 6.1, 6.6):
// - econ_merged: every guest YEAR had merged before ECON existed. Such a guest holds no ECON value (the ECON tables did
//   not exist), so there is nothing to run for it.
// - econ_course_baseline: every course completion at launch (never a course reward; the report's ungranted list leaves
//   them out).
// - econ_launch_starter: every holder already declared at launch (live, a valid major): owed the starter once, paid by
//   its next settle (the launch snapshot is the only source of a starter besides a declaration ECON saw).
// (econ_grandfather, the courses under way when the book gate first turned on, is written by the grandfather pass, in
// the transaction that records gate_on_at; spec 6.6.)
// - welcome_max_holder: the highest holders.id at launch (YEAR's holders.id is INTEGER PRIMARY KEY AUTOINCREMENT, so ids
//   only grow and are never reused); the welcome grant is for holders up to it.
const SCHEMA_DDL = `
  CREATE TABLE econ_meta (k TEXT PRIMARY KEY, v TEXT);
  CREATE TABLE econ_wallet (
    holder INTEGER PRIMARY KEY,
    silver INTEGER NOT NULL DEFAULT 0 CHECK (silver >= 0 AND silver <= 100000000),
    bag_pages INTEGER NOT NULL DEFAULT 1 CHECK (bag_pages BETWEEN 1 AND 3),
    guest_merged_at INTEGER,
    tasks_done INTEGER NOT NULL DEFAULT 0,
    task_seq INTEGER NOT NULL DEFAULT 0 CHECK (task_seq >= 0),
    last_task_at INTEGER,
    seen_ledger_id INTEGER NOT NULL DEFAULT 0,
    rev INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE econ_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    holder INTEGER NOT NULL,
    kind TEXT NOT NULL,
    qty INTEGER NOT NULL CHECK (qty > 0),
    bound INTEGER NOT NULL DEFAULT 0 CHECK (bound IN (0, 1)),
    bind_contents INTEGER NOT NULL DEFAULT 0 CHECK (bind_contents IN (0, 1)),
    place TEXT NOT NULL CHECK (place IN ('bag', 'pending', 'worn', 'listed')),
    slot INTEGER,
    wear_slot TEXT,
    listing INTEGER,
    created INTEGER NOT NULL,
    origin INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX econ_items_slot ON econ_items(holder, slot) WHERE place = 'bag';
  CREATE UNIQUE INDEX econ_items_worn ON econ_items(holder, wear_slot) WHERE place = 'worn';
  CREATE INDEX econ_items_holder ON econ_items(holder, place);
  CREATE TABLE econ_passes (
    holder INTEGER NOT NULL, dept_id TEXT NOT NULL,
    n INTEGER NOT NULL CHECK (n >= 0 AND n <= ${PASS_SCHEMA_MAX}),
    PRIMARY KEY (holder, dept_id)
  );
  CREATE TABLE econ_enrol (
    holder INTEGER NOT NULL, course_id TEXT NOT NULL, at INTEGER NOT NULL,
    PRIMARY KEY (holder, course_id)
  );
  CREATE TABLE econ_grandfather (
    holder INTEGER NOT NULL, course_id TEXT NOT NULL,
    PRIMARY KEY (holder, course_id)
  );
  CREATE TABLE econ_tasks (
    holder INTEGER NOT NULL, seq INTEGER NOT NULL CHECK (seq > 0),
    def_id TEXT NOT NULL, dept_id TEXT NOT NULL, place TEXT NOT NULL,
    created INTEGER NOT NULL, arrived_at INTEGER,
    PRIMARY KEY (holder, seq)
  );
  CREATE TABLE econ_listings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    seller INTEGER NOT NULL, seller_name TEXT NOT NULL, kind TEXT NOT NULL,
    qty_start INTEGER NOT NULL CHECK (qty_start > 0), qty_left INTEGER NOT NULL CHECK (qty_left >= 0),
    unit_price INTEGER NOT NULL CHECK (unit_price > 0),
    fee INTEGER NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('open', 'sold', 'cancelled', 'expired', 'removed')),
    closed_at INTEGER
  );
  CREATE INDEX econ_listings_open ON econ_listings(state, kind, unit_price, created);
  CREATE INDEX econ_listings_seller ON econ_listings(seller, state);
  CREATE TABLE econ_ledger (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    holder INTEGER NOT NULL, at INTEGER NOT NULL,
    kind TEXT NOT NULL,
    item_kind TEXT, qty_delta INTEGER NOT NULL DEFAULT 0,
    silver_delta INTEGER NOT NULL DEFAULT 0,
    dept_id TEXT, pass_delta INTEGER NOT NULL DEFAULT 0,
    item_id INTEGER, listing INTEGER, counterparty INTEGER,
    req_id TEXT, note TEXT
  );
  CREATE TABLE econ_ip (
    holder INTEGER NOT NULL, day_key TEXT NOT NULL, ip_hash TEXT NOT NULL,
    PRIMARY KEY (holder, day_key, ip_hash)
  );
  CREATE INDEX econ_ledger_holder ON econ_ledger(holder, id);
  CREATE INDEX econ_ledger_listing ON econ_ledger(listing) WHERE listing IS NOT NULL;
  CREATE TRIGGER econ_ledger_no_update BEFORE UPDATE ON econ_ledger BEGIN SELECT RAISE(ABORT, 'append-only'); END;
  CREATE TRIGGER econ_ledger_no_delete BEFORE DELETE ON econ_ledger
    WHEN (SELECT v FROM econ_meta WHERE k = 'forget_open') IS NOT '1'
    BEGIN SELECT RAISE(ABORT, 'append-only'); END;
  CREATE TABLE econ_requests (
    req_id TEXT PRIMARY KEY, holder INTEGER NOT NULL, at INTEGER NOT NULL, result TEXT NOT NULL
  );
  CREATE INDEX econ_requests_holder ON econ_requests(holder);
  CREATE TABLE econ_merged (
    guest INTEGER PRIMARY KEY, account INTEGER NOT NULL, at INTEGER NOT NULL
  );
  CREATE TABLE econ_course_baseline (
    holder INTEGER NOT NULL, course_id TEXT NOT NULL,
    PRIMARY KEY (holder, course_id)
  );
  CREATE TABLE econ_launch_starter (holder INTEGER PRIMARY KEY);
  CREATE INDEX econ_ledger_buy ON econ_ledger(item_kind, id) WHERE kind = 'buy';
`;
// Added objects (ECON_ADDED_OBJECTS): books read per course (econ_progress: the course is passed at BOOKS_PER_COURSE)
// and the first-time guide's done mark (econ_guide).
const ADDED_DDL = `
  CREATE TABLE econ_progress (
    holder INTEGER NOT NULL, course_id TEXT NOT NULL,
    books INTEGER NOT NULL CHECK (books >= 0 AND books <= ${PROGRESS_SCHEMA_MAX}),
    PRIMARY KEY (holder, course_id)
  );
  CREATE TABLE econ_guide (holder INTEGER PRIMARY KEY, at INTEGER NOT NULL);
`;
const ADDED_SQL = new Map([
  ['table:econ_progress', ADDED_DDL.slice(ADDED_DDL.indexOf('CREATE TABLE econ_progress'), ADDED_DDL.indexOf(';', ADDED_DDL.indexOf('CREATE TABLE econ_progress')) + 1)],
  ['table:econ_guide', ADDED_DDL.slice(ADDED_DDL.indexOf('CREATE TABLE econ_guide'), ADDED_DDL.indexOf(';', ADDED_DDL.indexOf('CREATE TABLE econ_guide')) + 1)],
]);
const LAUNCH_SNAPSHOT = `
  INSERT OR IGNORE INTO econ_merged (guest, account, at)
    SELECT id, merged_into, COALESCE(merged_at, 0) FROM holders WHERE merged_into IS NOT NULL;
  INSERT OR IGNORE INTO econ_course_baseline (holder, course_id) SELECT holder, course_id FROM course_completions;
  INSERT OR IGNORE INTO econ_meta (k, v) SELECT 'welcome_max_holder', CAST(COALESCE(MAX(id), 0) AS TEXT) FROM holders;
`;

const CATALOGUE_ORDER = new Map(ITEMS.map((item, i) => [item.id, i]));
const isPosInt = (n) => Number.isSafeInteger(n) && n > 0;
const isStr = (s) => typeof s === 'string' && s.length > 0;
const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
/** Largest valid Date (ms). Beyond it renoDayKey throws, and 2**53 cannot be read back from SQLite. */
export const MAX_TIME_MS = 8.64e15;
/** A time in ms: a finite number in [0, MAX_TIME_MS], no coercion ('1', 1n, '' are not times). */
export const isTime = (t) => typeof t === 'number' && Number.isFinite(t) && t >= 0 && t <= MAX_TIME_MS;
/** Largest total of need/pity weights (crypto.randomInt needs a range below 2**48). */
export const MAX_WEIGHT_TOTAL = 1e9;
/** A study task's id: the holder's task seq, a positive safe integer (spec D1/D9). */
const isSeq = (n) => isPosInt(n);
/** null/undefined, or a plain object {deptId: non-negative safe integer} whose total is at most MAX_WEIGHT_TOTAL. */
const validWeights = (w) => {
  if (w == null) return true;
  if (typeof w !== 'object' || Array.isArray(w) || Object.getPrototypeOf(w) !== Object.prototype) return false;
  let total = 0;
  for (const [k, v] of Object.entries(w)) {
    if (bookIdFor(k) == null || !Number.isSafeInteger(v) || v < 0) return false;
    total += v;
    if (total > MAX_WEIGHT_TOTAL) return false;
  }
  return true;
};
const asOpts = (o) => (o && typeof o === 'object' ? o : {});
const fail = (code, extra) => (extra ? { ok: false, code, ...extra } : { ok: false, code });

function itemOut(r) {
  return {
    id: Number(r.id),
    kind: r.kind,
    qty: Number(r.qty),
    bound: Number(r.bound) === 1,
    bindContents: Number(r.bind_contents) === 1,
    place: r.place,
    slot: r.slot == null ? null : Number(r.slot),
    wearSlot: r.wear_slot ?? null,
  };
}

/**
 * Open ECON's store on YEAR's database. `launch` (default true, for tests and tools that stand in for a server) takes
 * the launch snapshot at once when ECON has not launched yet; the server's attach passes false and launches in its
 * last fallible step (index.js), and the admin CLI passes false and never launches.
 */
export function openEconStore({ yearStore, now = Date.now, rng = (n) => randomInt(0, n), launch = true, txHooks = true, firstClass = false } = {}) {
  if (!yearStore || !yearStore.db || typeof yearStore.tx !== 'function') {
    throw new Error('openEconStore needs yearStore with db and tx');
  }
  // FIRST_CLASS (attachEcon passes it only while the switch is in force): books read that pass `courseId`, the number
  // YEAR's completion check gets from the same rule (ECON's booksToPass hook). BOOKS_PER_COURSE stays every bar's top.
  const firstClassOn = firstClass === true;
  const passAt = (courseId) => booksToPass(courseId, firstClassOn);
  const { db } = yearStore;
  const catalogOpts = typeof yearStore.credits120 === 'boolean' ? { credits120: yearStore.credits120 } : undefined;
  const lookupCourse = (id) => courseById(id, catalogOpts);
  // `txHooks: false` (the admin CLI on a YEAR store an attached ECON already hooks)
  // registers nothing on the YEAR store and leaves its hooks as they are; this store's own transactions (tx, and
  // every outer call) then run its refill step and drop its marks themselves.
  const tx = txHooks !== false ? yearStore.tx : (fn) => {
    if (db.isTransaction) return yearStore.tx(fn); // inside a transaction already: its owner finishes it
    let r;
    try {
      r = yearStore.tx(() => { const v = fn(); flushRefills(); mergedNow.clear(); return v; });
    } catch (e) {
      refillMarks.clear(); mergeBrought.clear(); mergedNow.clear(); commitQueue.length = 0;
      throw e;
    }
    runCommitQueue();
    return r;
  };

  // ---- schema (econ_meta.schema_id and the exact object set, spec 8 / 10) ----
  // No ECON tables: create the released schema (and its markers) in one transaction; the launch snapshot is not taken
  // here (J1). The released schema (marker and exact objects): use it. A schema read and found different: refuse,
  // writing nothing. A read that fails throws (J3: the attach holds).
  const econTables = () => db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name GLOB 'econ_*'").all();
  const schemaVersion = () => {
    if (!econTables().some((r) => r.name === 'econ_meta')) return 0;
    const r = db.prepare("SELECT v FROM econ_meta WHERE k = 'schema_version'").get();
    return r ? Number(r.v) || 0 : 0;
  };
  const status = econSchemaStatus(db);
  if (status.state === 'none') {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(SCHEMA_DDL);
      db.exec(ADDED_DDL);
      db.prepare("INSERT INTO econ_meta (k, v) VALUES ('forget_open', '0')").run();
      db.prepare("INSERT INTO econ_meta (k, v) VALUES ('schema_version', ?)").run(String(ECON_SCHEMA_VERSION));
      db.prepare("INSERT INTO econ_meta (k, v) VALUES ('schema_id', ?)").run(ECON_SCHEMA_ID);
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch {}
      throw e;
    }
  } else if (status.state === 'refused') {
    throw new EconSchemaError(status.found);
  } else if (status.missing?.length) {
    // A released database from before the added objects: they are created here, once, each with its one definition.
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const name of status.missing) db.exec(ADDED_SQL.get(name));
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch {}
      throw e;
    }
  }

  // ---- prepared statements ----
  const q = {};
  const P = (k, sql) => { q[k] = db.prepare(sql); };
  P('holder', 'SELECT id, kind, pid, merged_into, merged_at, created, department FROM holders WHERE id = ?');
  P('metaGet', 'SELECT v FROM econ_meta WHERE k = ?');
  P('metaSet', 'INSERT OR REPLACE INTO econ_meta (k, v) VALUES (?, ?)');
  P('metaIns', 'INSERT OR IGNORE INTO econ_meta (k, v) VALUES (?, ?)');
  P('walletIns', 'INSERT OR IGNORE INTO econ_wallet (holder) VALUES (?)');
  P('wallet', 'SELECT * FROM econ_wallet WHERE holder = ?');
  P('walletBump', 'UPDATE econ_wallet SET rev = rev + 1 WHERE holder = ?');
  P('walletSilver', `UPDATE econ_wallet SET silver = silver + ? WHERE holder = ? AND silver + ? >= 0 AND silver + ? <= ${MAX_SILVER}`);
  P('walletPages', 'UPDATE econ_wallet SET bag_pages = bag_pages + 1 WHERE holder = ? AND bag_pages = ?');
  P('walletTasks', 'UPDATE econ_wallet SET tasks_done = tasks_done + 1 WHERE holder = ?');
  P('walletMerged', 'UPDATE econ_wallet SET guest_merged_at = ? WHERE holder = ? AND guest_merged_at IS NULL');
  // UPDATE then INSERT (an upsert would CHECK the negative candidate row before resolving the conflict).
  P('passUpd', 'UPDATE econ_passes SET n = n + ? WHERE holder = ? AND dept_id = ?');
  P('passIns', 'INSERT INTO econ_passes (holder, dept_id, n) VALUES (?, ?, ?)');
  P('passGet', 'SELECT n FROM econ_passes WHERE holder = ? AND dept_id = ?');
  P('passAll', 'SELECT dept_id, n FROM econ_passes WHERE holder = ? ORDER BY dept_id');
  P('ledgerIns', `INSERT INTO econ_ledger
    (holder, at, kind, item_kind, qty_delta, silver_delta, dept_id, pass_delta, item_id, listing, counterparty, req_id, note)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  P('ledgerHasKind', 'SELECT 1 AS ok FROM econ_ledger WHERE holder = ? AND kind = ? LIMIT 1');
  P('ledgerHasKindNote', 'SELECT 1 AS ok FROM econ_ledger WHERE holder = ? AND kind = ? AND note = ? LIMIT 1');
  P('seasonGiftPaid', "SELECT silver_delta FROM econ_ledger WHERE holder = ? AND kind = 'season_gift' AND note = ? LIMIT 1");
  P('rewardNotes', "SELECT DISTINCT note FROM econ_ledger WHERE holder = ? AND kind = 'course_reward' AND note IS NOT NULL");
  P('questRewardNotes', "SELECT DISTINCT note FROM econ_ledger WHERE holder = ? AND kind = 'quest_reward' AND note IS NOT NULL");
  P('questRewardSilver', "SELECT COALESCE(SUM(silver_delta), 0) AS s FROM econ_ledger WHERE holder = ? AND kind = 'quest_reward' AND note = ?");
  P('compHas', 'SELECT 1 AS ok FROM course_completions WHERE holder = ? AND course_id = ?');
  P('counterToday', "SELECT COALESCE(-SUM(qty_delta), 0) AS n FROM econ_ledger WHERE holder = ? AND kind = 'counter_sell' AND note = ?");
  P('item', 'SELECT * FROM econ_items WHERE id = ?');
  P('itemsOf', 'SELECT * FROM econ_items WHERE holder = ? ORDER BY id');
  P('itemsView', `SELECT * FROM econ_items WHERE holder = ?
    ORDER BY CASE place WHEN 'bag' THEN 0 WHEN 'pending' THEN 1 WHEN 'worn' THEN 2 ELSE 3 END, slot, id`);
  P('bagAll', "SELECT * FROM econ_items WHERE holder = ? AND place = 'bag' ORDER BY slot");
  P('pendingAll', "SELECT * FROM econ_items WHERE holder = ? AND place = 'pending' ORDER BY id");
  P('wornAt', "SELECT * FROM econ_items WHERE holder = ? AND place = 'worn' AND wear_slot = ?");
  P('itemIns', `INSERT INTO econ_items (holder, kind, qty, bound, bind_contents, place, slot, wear_slot, listing, created, origin)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`);
  P('itemQty', 'UPDATE econ_items SET qty = ? WHERE id = ?');
  P('itemDel', 'DELETE FROM econ_items WHERE id = ?');
  P('itemToBag', "UPDATE econ_items SET place = 'bag', slot = ?, wear_slot = NULL, listing = NULL WHERE id = ?");
  P('itemToWorn', "UPDATE econ_items SET place = 'worn', slot = NULL, wear_slot = ?, listing = NULL WHERE id = ?");
  P('itemSlot', 'UPDATE econ_items SET slot = ? WHERE id = ?');
  P('itemBind', "UPDATE econ_items SET bound = 1 WHERE id = ? AND holder = ? AND place = 'bag'");
  let petHooks = null;
  // QUAD_FUN (server/quadfun): set while the quadfun module is attached, null otherwise (setQuadFunHooks). Every hook runs
  // in its own SAVEPOINT (quadfunHook below): a failure rolls back only its own writes and never the action around it.
  // onTaskClaimInTx / onCourseSessionInTx: the churro's study XP (a YEAR deed with 0 WB and 0 credits, under a key this
  // store fixes); onMergeInTx(guestId, accountId, at); onForgetInTx(holderId).
  let quadfunHooks = null;
  // SNOW GOLEM (server/golem): its own slot, so setting or clearing it never touches the pets' hooks.
  let golemHooks = null;
  /** The Golem's merge hook: never fails a merge (its rows are reconciled when the Golem opens again). */
  const golemMerge = (guestId, accountId, extra) => {
    try { golemHooks?.onMergeInTx?.(guestId, accountId, extra); } catch { /* the golem hook keeps its own savepoint */ }
  };
  // Grandfathering (spec 6.6) is derived from data, never a flag on the enrolment row: a course is grandfathered for a
  // holder while econ_grandfather lists it (written once by the grandfather pass with gate_on_at; drop and re-enrol never
  // touch it; a merge moves it; forget deletes it).
  P('enrolAll', `SELECT e.course_id AS course_id, e.at AS at, EXISTS (SELECT 1 FROM econ_grandfather g
    WHERE g.holder = e.holder AND g.course_id = e.course_id) AS grandfathered FROM econ_enrol e WHERE e.holder = ? ORDER BY e.at, e.course_id`);
  P('enrolGet', 'SELECT * FROM econ_enrol WHERE holder = ? AND course_id = ?');
  P('enrolIns', 'INSERT INTO econ_enrol (holder, course_id, at) VALUES (?, ?, ?)');
  P('enrolDel', 'DELETE FROM econ_enrol WHERE holder = ? AND course_id = ?');
  P('enrolLoad', `SELECT COUNT(*) AS n FROM econ_enrol e WHERE e.holder = ? AND NOT EXISTS (SELECT 1 FROM econ_grandfather g
    WHERE g.holder = e.holder AND g.course_id = e.course_id)`);
  P('grandHas', 'SELECT 1 AS ok FROM econ_grandfather WHERE holder = ? AND course_id = ?');
  P('grandIns', 'INSERT OR IGNORE INTO econ_grandfather (holder, course_id) VALUES (?, ?)');
  P('grandMove', 'INSERT OR IGNORE INTO econ_grandfather (holder, course_id) SELECT ?, course_id FROM econ_grandfather WHERE holder = ?');
  P('enrolGrand', 'INSERT OR IGNORE INTO econ_enrol (holder, course_id, at) VALUES (?, ?, ?)');
  // A course enrolled while YEAR lists it completed (a completion ECON did not see clean up: ECON off, an offline merge):
  // owed work (debtOf), unenrolled by the settle exactly as the live completion path does.
  P('enrolDone', `SELECT e.course_id AS course_id FROM econ_enrol e WHERE e.holder = ? AND EXISTS (SELECT 1 FROM course_completions c
    WHERE c.holder = e.holder AND c.course_id = e.course_id) ORDER BY e.course_id`);
  // Rolling study tasks (spec D1): a row exists only while the task is open; claiming deletes it.
  P('taskAll', 'SELECT * FROM econ_tasks WHERE holder = ? ORDER BY seq');
  P('taskGet', 'SELECT * FROM econ_tasks WHERE holder = ? AND seq = ?');
  P('taskIns', 'INSERT INTO econ_tasks (holder, seq, def_id, dept_id, place, created) VALUES (?, ?, ?, ?, ?, ?)');
  P('taskDel', 'DELETE FROM econ_tasks WHERE holder = ? AND seq = ?');
  P('taskArrive', 'UPDATE econ_tasks SET arrived_at = ? WHERE holder = ? AND seq = ? AND arrived_at IS NULL');
  P('taskLeave', 'UPDATE econ_tasks SET arrived_at = NULL WHERE holder = ? AND seq = ?');
  // A server clock set back: an arrival or a creation time later than now is moved to now.
  P('taskArriveClamp', 'UPDATE econ_tasks SET arrived_at = ? WHERE holder = ? AND seq = ? AND arrived_at > ?');
  P('taskCreatedClamp', 'UPDATE econ_tasks SET created = ? WHERE holder = ? AND seq = ? AND created > ?');
  P('walletSeq', 'UPDATE econ_wallet SET task_seq = ? WHERE holder = ? AND task_seq = ?');
  P('walletLastTask', 'UPDATE econ_wallet SET last_task_at = ? WHERE holder = ?');
  P('walletLastTaskMax', 'UPDATE econ_wallet SET last_task_at = ? WHERE holder = ? AND (last_task_at IS NULL OR last_task_at < ?)');
  P('walletPagesSet', 'UPDATE econ_wallet SET bag_pages = ? WHERE holder = ?');
  // Counts a merged guest brought for one Reno day (spec 6.1): zero-delta merge_in rows, note '<what> <dayKey> <n>'.
  P('mergedCount', `SELECT COALESCE(SUM(CAST(substr(note, ?) AS INTEGER)), 0) AS n FROM econ_ledger
    WHERE holder = ? AND kind = 'merge_in' AND item_kind IS NULL AND note LIKE ?`);
  // Claims of one Reno day: task_reward notes are '<dayKey>#<seq>'.
  P('taskClaimsOn', `SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'task_reward'
    AND note >= ? AND note < ?`);
  P('sessionsOfCourse', 'SELECT COUNT(*) AS n FROM course_sessions WHERE holder = ? AND course_id = ?');
  P('lastSessionChest', "SELECT MAX(id) AS id FROM econ_ledger WHERE holder = ? AND kind = 'session_chest'");
  // A request id is unique across all holders (spec 9): one receipt per req, whoever holds it.
  P('reqGet', 'SELECT holder, at, result FROM econ_requests WHERE req_id = ?');
  P('reqIns', 'INSERT INTO econ_requests (req_id, holder, at, result) VALUES (?, ?, ?, ?)');
  // Every request id of a merged guest moves to the account (spec 6.1/9): the row is re-keyed to the account, a result
  // still inside REQUEST_TTL_MS as it is, an older one as a tombstone, so a guest's req resent on the account never acts
  // twice, at any age. (Before the merge runs the receipt is the guest's, and the account's resend is answered retired.)
  P('reqMove', `UPDATE econ_requests SET holder = ?, result = CASE WHEN at < ? THEN '' ELSE result END WHERE holder = ?`);
  // Spec 9: a stored result older than REQUEST_TTL_MS becomes a tombstone (result ''), deleted after REQUEST_TOMB_TTL_MS.
  P('reqTomb', "UPDATE econ_requests SET result = '' WHERE at < ? AND result != ''");
  P('reqPrune', 'DELETE FROM econ_requests WHERE at < ?');
  // Guests ECON has merged, and guests YEAR merged that ECON has not run yet (ECON off, another writer, a failed
  // settle). The pending lookup reads YEAR's holders by merged_into (no ECON index on a YEAR table: YEAR's own
  // forgetAccount reads it the same way).
  P('mergedGet', 'SELECT 1 AS ok FROM econ_merged WHERE guest = ?');
  P('mergedIns', 'INSERT INTO econ_merged (guest, account, at) VALUES (?, ?, ?)');
  // Merges YEAR made while ECON was off: replayed before ECON attaches, all of them, in YEAR's own order:
  // merged_at, then guest id. ECON keeps no order of its own. While ECON is attached no merge is ever pending: every
  // merge runs inside YEAR's merge transaction (mergeInTx). A server clock set back between ECON-off merges can change
  // which of them carries (one of the player's own guests either way; nothing is created twice).
  P('pendingMergesAll', `SELECT h.id AS id, h.merged_into AS account, h.merged_at AS at FROM holders h
    WHERE h.kind = 'guest' AND h.merged_into IS NOT NULL AND NOT EXISTS (SELECT 1 FROM econ_merged m WHERE m.guest = h.id)
    ORDER BY COALESCE(h.merged_at, 0), h.id`);
  P('deedHas', 'SELECT 1 AS ok FROM deeds WHERE holder = ? AND deed_key = ?');
  // A guest YEAR marked merged into this account that ECON has not recorded: while ECON is attached this can only be the
  // merge YEAR is running right now, in this transaction (G1: no merge is pending while ECON is on).
  P('pendingOne', `SELECT id AS ok FROM holders WHERE kind = 'guest' AND merged_into = ?
    AND NOT EXISTS (SELECT 1 FROM econ_merged m WHERE m.guest = holders.id) LIMIT 1`);
  P('pendingOther', `SELECT id FROM holders WHERE kind = 'guest' AND merged_into = ? AND id <> ?
    AND NOT EXISTS (SELECT 1 FROM econ_merged m WHERE m.guest = holders.id) LIMIT 1`);
  // Read-only lists for `econ report`, so an operator can compensate with
  // `econ adjust`. A completion after launch (not in the holder's econ_course_baseline rows; a merge that brought the
  // account a guest's pre-launch completion carries that baseline row, carryBaseline)
  // of a live holder with no course_reward
  // row of its own (markers included); a live holder with a major and no starter row.
  P('ungrantedCourses', `SELECT c.holder AS holder, c.course_id AS course_id, c.at AS at FROM course_completions c
    JOIN holders h ON h.id = c.holder AND h.merged_into IS NULL
    WHERE NOT EXISTS (SELECT 1 FROM econ_course_baseline b WHERE b.course_id = c.course_id AND b.holder = c.holder)
    AND NOT EXISTS (SELECT 1 FROM econ_ledger l WHERE l.holder = c.holder AND l.kind = 'course_reward' AND l.note = c.course_id)
    ORDER BY c.holder, c.at, c.course_id`);
  P('ungrantedStarters', `SELECT h.id AS holder, h.department AS department,
    EXISTS (SELECT 1 FROM econ_launch_starter s WHERE s.holder = h.id) AS launch FROM holders h
    WHERE h.merged_into IS NULL AND h.department IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM econ_ledger l WHERE l.holder = h.id AND l.kind = 'starter') ORDER BY h.id`);
  P('launchStarterHas', 'SELECT 1 AS ok FROM econ_launch_starter WHERE holder = ?');
  P('baselineOf', 'SELECT course_id FROM econ_course_baseline WHERE holder = ? ORDER BY course_id');
  P('baselineIns', 'INSERT OR IGNORE INTO econ_course_baseline (holder, course_id) VALUES (?, ?)');
  P('baselineHas', 'SELECT 1 AS ok FROM econ_course_baseline WHERE holder = ? AND course_id = ?');
  P('completionAt', 'SELECT at FROM course_completions WHERE holder = ? AND course_id = ?');
  P('grantMark', "SELECT 1 AS ok FROM econ_ledger WHERE holder = ? AND kind IN ('welcome', 'starter', 'course_reward', 'quest_reward') LIMIT 1");
  // A guest's task claims and counter books per Reno day (all its days: pacing carries every one, spec 6.1).
  P('taskDaysOf', `SELECT substr(note, 1, instr(note, '#') - 1) AS day, COUNT(*) AS n FROM econ_ledger
    WHERE holder = ? AND kind = 'task_reward' AND instr(note, '#') > 1 GROUP BY day ORDER BY day`);
  P('counterDaysOf', `SELECT note AS day, -SUM(qty_delta) AS n FROM econ_ledger
    WHERE holder = ? AND kind = 'counter_sell' AND note IS NOT NULL GROUP BY note ORDER BY note`);
  P('ipIns', 'INSERT OR IGNORE INTO econ_ip (holder, day_key, ip_hash) VALUES (?, ?, ?)');
  P('ipPrune', 'DELETE FROM econ_ip WHERE day_key < ?');
  P('listingsOpenOf', "SELECT id FROM econ_listings WHERE seller = ? AND state = 'open'");
  // Books read per course (econ_progress): every change also writes a ledger row (`read`, note = course id, for a read;
  // `progress`, note '<courseId> <delta> <why>', for a merge or the launch pass), so the rows add up to the ledger.
  P('progGet', 'SELECT books FROM econ_progress WHERE holder = ? AND course_id = ?');
  P('progAll', 'SELECT course_id, books FROM econ_progress WHERE holder = ? ORDER BY course_id');
  P('progSet', 'INSERT INTO econ_progress (holder, course_id, books) VALUES (?, ?, ?) ON CONFLICT (holder, course_id) DO UPDATE SET books = excluded.books');
  P('progDel', 'DELETE FROM econ_progress WHERE holder = ?');
  P('compAllOf', 'SELECT course_id FROM course_completions WHERE holder = ?');
  P('sessCountsOf', 'SELECT course_id, COUNT(*) AS n FROM course_sessions WHERE holder = ? GROUP BY course_id');
  P('guideHas', 'SELECT 1 AS ok FROM econ_guide WHERE holder = ?');
  P('guideIns', 'INSERT OR IGNORE INTO econ_guide (holder, at) VALUES (?, ?)');
  P('lastLessonBooks', "SELECT id, at, item_kind, note FROM econ_ledger WHERE holder = ? AND kind = 'lesson_books' ORDER BY id DESC LIMIT 1");
  P('bagKind', "SELECT * FROM econ_items WHERE holder = ? AND place = 'bag' AND kind = ? ORDER BY bound DESC, qty ASC, slot DESC");
  P('listingClose', "UPDATE econ_listings SET state = ?, closed_at = ? WHERE id = ? AND state = 'open'");

  // ---- transaction helpers ----
  let spSeq = 0;
  let reqCtx = null;
  // The guest whose own debts are being settled while YEAR has marked it merged and ECON has not run its merge yet
  // LiveHolder admits exactly that guest, for exactly that settle.
  let actingGuest = null;

  // PROF_ERRANDS (server/errands): set while the errands module is attached, null otherwise (setErrandHooks).
  // isActiveQuestItem(holderId, kind): a parcel an active errand still needs (destroy refuses it);
  // onMergeInTx(guestId, accountId, at): the errand rows of a merging guest, inside this merge's transaction.
  let errandHooks = null;
  const errandItemQ = {
    oneOf: db.prepare(`SELECT * FROM econ_items WHERE holder = ? AND kind = ? AND place IN ('bag', 'pending')
      ORDER BY CASE place WHEN 'bag' THEN 0 ELSE 1 END, id LIMIT 1`),
    count: db.prepare("SELECT COALESCE(SUM(qty), 0) AS n FROM econ_items WHERE holder = ? AND kind = ? AND place IN ('bag', 'pending')"),
    paidOn: db.prepare(`SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'errand_reward' AND silver_delta > 0
      AND substr(note, 1, 10) = ?`),
  };

  function requireTx(name) {
    if (!db.isTransaction) throw new Error(`econ.${name} must run inside a transaction`);
  }

  const refused = (r) => r === false || r == null || (typeof r === 'object' && r.ok !== true);

  /** Run fn inside a SAVEPOINT; roll it back on a refusal or a throw. */
  function guarded(name, fn) {
    requireTx(name);
    const sp = `econ_sp_${++spSeq}`;
    // The refill marks and the merge's completions are per transaction state: a savepoint rolled back takes back what
    // it added to them too (a refused withRequest inside a larger transaction left a mark).
    const marks0 = new Set(refillMarks);
    const brought0 = new Map([...mergeBrought].map(([k, v]) => [k, new Set(v)]));
    const merged0 = new Map(mergedNow);
    const queued0 = commitQueue.length;
    const restore = () => {
      refillMarks.clear(); for (const h of marks0) refillMarks.add(h);
      mergeBrought.clear(); for (const [k, v] of brought0) mergeBrought.set(k, v);
      mergedNow.clear(); for (const [k, v] of merged0) mergedNow.set(k, v);
      commitQueue.length = queued0;
    };
    db.exec(`SAVEPOINT ${sp}`);
    let r;
    try {
      r = fn();
    } catch (e) {
      try { db.exec(`ROLLBACK TO ${sp}`); db.exec(`RELEASE ${sp}`); } catch {}
      restore();
      throw e;
    }
    if (refused(r)) { db.exec(`ROLLBACK TO ${sp}`); restore(); }
    db.exec(`RELEASE ${sp}`);
    return r;
  }

  function liveHolder(holderId) {
    if (!Number.isInteger(holderId) || holderId <= 0) return null;
    const row = q.holder.get(holderId);
    if (!row) return null;
    if (row.merged_into != null && !(actingGuest === holderId && !q.mergedGet.get(holderId))) return null;
    return row;
  }

  /** null when the holder may act; else { ok: false, code } (bad_args for a malformed id, retired otherwise). */
  function holderRefusal(holderId) {
    if (!isPosInt(holderId)) return fail('bad_args');
    return liveHolder(holderId) ? null : fail('retired');
  }

  function ensureWalletRow(holderId) {
    q.walletIns.run(holderId);
    return q.wallet.get(holderId);
  }

  const bump = (holderId) => { q.walletBump.run(holderId); };

  /**
   * Append one ledger row and apply its Silver and pass deltas to the wallet and econ_passes.
   * Item rows are the caller's job (they reference the returned ledger id as origin).
   */
  function ledger(holderId, kind, {
    itemKind = null, qty = 0, silver = 0, dept = null, pass = 0, itemId = null, listing = null, counterparty = null,
    note = null, at = now(),
  } = {}) {
    if (!LEDGER_KIND_SET.has(kind)) throw new Error(`econ: unknown ledger kind ${kind}`);
    if (qty !== 0 && !itemKind) throw new Error('econ: qty delta without item kind');
    if (silver !== 0) {
      const r = q.walletSilver.run(silver, holderId, silver, silver);
      if (Number(r.changes) !== 1) throw new Error('econ: silver out of range');
    }
    if (pass !== 0) {
      if (!dept) throw new Error('econ: pass delta without dept');
      if (Number(q.passUpd.run(pass, holderId, dept).changes) === 0) q.passIns.run(holderId, dept, pass);
    }
    const reqId = reqCtx && reqCtx.holder === holderId ? reqCtx.req : null;
    const info = q.ledgerIns.run(holderId, at, kind, itemKind, qty, silver, dept, pass, itemId, listing, counterparty,
      reqId, note == null ? null : String(note));
    return Number(info.lastInsertRowid);
  }

  const sameStack = (r, kind, bound, bc) =>
    r.kind === kind && Number(r.bound) === bound && Number(r.bind_contents) === bc;

  /** Where qty of (kind, bound, bc) would land: bag stacks, free bag slots, then pending stacks and new rows. */
  function planPlacement(holderId, kind, qty, bound, bc) {
    const stack = stackSize(kind);
    const pages = Number(q.wallet.get(holderId)?.bag_pages || 1);
    const bag = q.bagAll.all(holderId);
    let left = qty;
    const fills = [];
    for (const r of bag) {
      if (left <= 0) break;
      if (!sameStack(r, kind, bound, bc) || Number(r.qty) >= stack) continue;
      const add = Math.min(stack - Number(r.qty), left);
      fills.push({ id: Number(r.id), qty: Number(r.qty) + add });
      left -= add;
    }
    const occupied = new Set(bag.map((r) => Number(r.slot)));
    const newBag = [];
    while (left > 0) {
      const slot = firstFreeSlot(occupied, pages);
      if (slot < 0) break;
      occupied.add(slot);
      const put = Math.min(stack, left);
      newBag.push({ slot, qty: put });
      left -= put;
    }
    const pendingQty = left;
    const pend = q.pendingAll.all(holderId);
    const pendFills = [];
    for (const r of pend) {
      if (left <= 0) break;
      if (!sameStack(r, kind, bound, bc) || Number(r.qty) >= stack) continue;
      const add = Math.min(stack - Number(r.qty), left);
      pendFills.push({ id: Number(r.id), qty: Number(r.qty) + add });
      left -= add;
    }
    const newPending = [];
    while (left > 0) {
      const put = Math.min(stack, left);
      newPending.push(put);
      left -= put;
    }
    return { fills, newBag, pendFills, newPending, pendingQty, pendingRows: pend.length };
  }

  function applyPlacement(holderId, kind, bound, bc, plan, origin, at) {
    for (const f of [...plan.fills, ...plan.pendFills]) q.itemQty.run(f.qty, f.id);
    for (const b of plan.newBag) q.itemIns.run(holderId, kind, b.qty, bound, bc, 'bag', b.slot, null, at, origin);
    for (const n of plan.newPending) q.itemIns.run(holderId, kind, n, bound, bc, 'pending', null, null, at, origin);
  }

  const silverRoom = (holderId) => MAX_SILVER - Number(q.wallet.get(holderId)?.silver || 0);

  /** Remove n from an item row (delete when it reaches 0). */
  function takeFrom(row, n) {
    const left = Number(row.qty) - n;
    if (left < 0) throw new Error('econ: take more than held');
    if (left === 0) q.itemDel.run(row.id);
    else q.itemQty.run(left, row.id);
  }

  function ownedItem(holderId, itemId) {
    if (!Number.isInteger(itemId) || itemId <= 0) return null;
    const row = q.item.get(itemId);
    if (!row || Number(row.holder) !== holderId) return null;
    return row;
  }

  // ---- operations (bodies run inside guarded(); refusals come before any write or are rolled back) ----

  function grantBody(holderId, kind, qty, opts) {
    const {
      bound = false, bindContents = false, ledgerKind, silver = 0, note = null, system = false, at = now(),
    } = asOpts(opts);
    const no = holderRefusal(holderId);
    if (no) return no;
    if (!itemById(kind) || !isPosInt(qty)) return fail('bad_args');
    if (!LEDGER_KIND_SET.has(ledgerKind)) return fail('bad_args');
    if (!Number.isInteger(silver) || silver < 0 || !isTime(at)) return fail('bad_args');
    ensureWalletRow(holderId);
    const b = bound ? 1 : 0;
    const cat = itemById(kind).category;
    const bc = bindContents && (cat === 'chest' || cat === 'box') ? 1 : 0;
    const plan = planPlacement(holderId, kind, qty, b, bc);
    if (!system && plan.pendingQty > 0 && plan.pendingRows >= PENDING_SOFT_CAP) return fail('pending_full');
    const s = Math.min(silver, silverRoom(holderId));
    const origin = ledger(holderId, ledgerKind, { itemKind: kind, qty, silver: s, note, at });
    applyPlacement(holderId, kind, b, bc, plan, origin, at);
    bump(holderId);
    return { ok: true, kind, qty, silver: s, pending: plan.pendingQty, ledgerId: origin };
  }

  /** Silver-only system grant (welcome); clamped to MAX_SILVER. */
  function creditSilver(holderId, kind, silver, note, at) {
    ensureWalletRow(holderId);
    const s = Math.min(silver, silverRoom(holderId));
    const id = ledger(holderId, kind, { silver: s, note, at });
    bump(holderId);
    return { silver: s, ledgerId: id };
  }

  /**
   * The Book Chest buckets of one holder now (shared courseChestPlan), reads only: the server's catalogue, the major,
   * the plan, passed courses, books read, and the books held in the bag and in Pending.
   */
  function chestPlan(holderId) {
    const h = liveHolder(holderId);
    if (!h) return { onCourse: [], major: [], any: [], pity: false };
    const held = {};
    for (const r of [...q.bagAll.all(holderId), ...q.pendingAll.all(holderId)]) {
      if (itemById(r.kind)?.category === 'book') held[r.kind] = (held[r.kind] || 0) + Number(r.qty);
    }
    const majorDeptId = validDepartmentId(h.department);
    return courseChestPlan({
      catalogue: coursesForCatalog(catalogOpts),
      declared: !!majorDeptId,
      majorDeptId: majorDeptId || null,
      enrolled: q.enrolAll.all(holderId).map((e) => e.course_id),
      completed: completedOf(holderId),
      progress: progressMap(holderId),
      held,
    });
  }

  function openContainerBody(holderId, itemId, opts) {
    // `courses: true` (the book rule): a Book Chest drops course books from the holder's chest plan. need / pity are
    // the dormant book gate's department weights. `allowUnr: true` is required to open chest.unr.
    const { need = null, pity = null, courses = false, allowUnr = false } = asOpts(opts);
    if (!validWeights(need) || !validWeights(pity) || typeof courses !== 'boolean') return fail('bad_args');
    const no = holderRefusal(holderId);
    if (no) return no;
    if (!isPosInt(itemId)) return fail('bad_args');
    const row = ownedItem(holderId, itemId);
    if (!row) return fail('no_item');
    if (row.place !== 'bag') return fail(row.place === 'worn' ? 'worn' : 'no_item');
    const cat = itemById(row.kind)?.category;
    if (cat !== 'chest' && cat !== 'box') return fail('no_use', { reason: 'not_container' });
    const isUnrChest = row.kind === UNR_CHEST_ID;
    if (isUnrChest && allowUnr !== true) return fail('no_use', { reason: 'unr_only' });
    ensureWalletRow(holderId);
    const at = now();
    const lk = 'chest_open'; // spec 8.1: one kind for chests and boxes; item_kind tells them apart
    const drops = isUnrChest ? rollUnrChest()
      : cat !== 'chest' ? rollClothingBox({ rng })
        : courses ? rollCourseChest({ rng, plan: chestPlan(holderId) })
          : rollBookChest({ rng, need, pity });
    // Only bind_contents decides for regular chests/boxes (a merged chest carries it); chest.unr always drops bound pieces.
    const bindOut = isUnrChest || Number(row.bind_contents) === 1 ? 1 : 0;
    ledger(holderId, lk, { itemKind: row.kind, qty: -1, itemId: Number(row.id), at });
    takeFrom(row, 1);
    const opened = [];
    for (const d of drops) {
      const plan = planPlacement(holderId, d.id, d.qty, bindOut, 0);
      const origin = ledger(holderId, lk, { itemKind: d.id, qty: d.qty, itemId: Number(row.id), at });
      applyPlacement(holderId, d.id, bindOut, 0, plan, origin, at);
      opened.push({ kind: d.id, qty: d.qty });
    }
    if (row.kind === 'chest.book' && petHooks?.onChestOpenInTx) {
      try {
        petHooks.onChestOpenInTx(holderId, {
          chestRow: row,
          bindOut,
          opened,
          at,
          grantPetDrop: (dropKind, dropBind, note) => {
            if (!isPetKind(dropKind)) return false;
            const b = dropBind ? 1 : 0;
            const plan = planPlacement(holderId, dropKind, 1, b, 0);
            const origin = ledger(holderId, 'pet_drop', { itemKind: dropKind, qty: 1, itemId: Number(row.id), note: note || 'chest', at });
            applyPlacement(holderId, dropKind, b, 0, plan, origin, at);
            opened.push({ kind: dropKind, qty: 1 });
            return true;
          },
        });
      } catch { /* pet hook never rolls back chest open */ }
    }
    bump(holderId);
    return { ok: true, opened, bound: bindOut === 1 };
  }

  function readBookBody(holderId, itemId, opts) {
    const { enrolled = false, grandfathered = false, sessionsLeft = 0 } = asOpts(opts);
    const no = holderRefusal(holderId);
    if (no) return no;
    if (!isPosInt(itemId)) return fail('bad_args');
    const row = ownedItem(holderId, itemId);
    if (!row) return fail('no_item');
    if (row.place !== 'bag') return fail('no_item');
    const item = itemById(row.kind);
    if (!item || item.category !== 'book') return fail('no_use', { reason: 'not_book' });
    const passes = Number(q.passGet.get(holderId, item.deptId)?.n || 0);
    const check = canRead({ enrolled, grandfathered, sessionsLeft, passes });
    if (!check.ok) return fail('no_use', { reason: check.reason });
    ensureWalletRow(holderId);
    ledger(holderId, 'read', { itemKind: row.kind, qty: -1, dept: item.deptId, pass: 1, itemId: Number(row.id) });
    takeFrom(row, 1);
    bump(holderId);
    try { petHooks?.onBookReadInTx?.(holderId, { kind: row.kind, courseId: null, at: now() }); } catch { /* pet hook never rolls back book read */ }
    return { ok: true, deptId: item.deptId, passes: passes + 1 };
  }

  function usePassBody(holderId, deptId) {
    if (!isPosInt(holderId) || !liveHolder(holderId) || !isStr(deptId)) return false;
    const n = Number(q.passGet.get(holderId, deptId)?.n || 0);
    if (n <= 0) return false;
    ensureWalletRow(holderId);
    ledger(holderId, 'pass_use', { dept: deptId, pass: -1 });
    bump(holderId);
    return true;
  }

  // ---- books read per course (books that pass courses) ----

  /** Books read for one course (0 without a row). Reads only. */
  function booksRead(holderId, courseId) {
    return Number(q.progGet.get(holderId, courseId)?.books || 0);
  }

  /** {courseId: books read} for every row of the holder. Reads only. */
  function progressMap(holderId) {
    const out = {};
    for (const r of q.progAll.all(holderId)) out[r.course_id] = Number(r.books);
    return out;
  }

  const completedOf = (holderId) => new Set(q.compAllOf.all(holderId).map((r) => r.course_id));

  /**
   * The courses a book of `deptId` can be read for now (shared bookTargets, default-pick order): a declared holder's
   * enrolled, unfinished course of the department; an undeclared holder's unlocked courses of it. Reads only.
   */
  function targetsFor(holderId, deptId) {
    const h = liveHolder(holderId);
    if (!h) return [];
    return bookTargets({
      list: coursesForDepartment(deptId, catalogOpts),
      declared: !!validDepartmentId(h.department),
      enrolled: q.enrolAll.all(holderId).map((e) => e.course_id),
      completed: completedOf(holderId),
      progress: progressMap(holderId),
    });
  }

  // The course rewards the read now running pays its reader: { holder, paid: Map courseId -> { silver, boxes } }.
  // courseRewardBody writes into it, readBody reports it. null outside a read.
  let readRewards = null;

  /**
   * Read one Skill Book for a course: the book (`itemId`, or the holder's bag stack of `kind`, bound stacks first)
   * must be of the course's department and the course a valid target (targetsFor; `courseId` chooses one, otherwise
   * the default pick). In the caller's transaction: −1 book, books + 1 for the course, then YEAR's completion check
   * (yearStore.completeCoursesInTx), so a completion that fails rolls the read back too.
   * A completed entry carries `reward: { silver, boxes }` only when this read paid that course's reward (silver: the
   * Wolf Bucks really credited); a course rewarded before has none.
   * Refusals: bad_args, no_item, no_use (not a book), no_course { deptId }, not_target { courseId, deptId },
   * course_full { courseId }.
   */
  function readBody(holderId, sel, at) {
    const no = holderRefusal(holderId);
    if (no) return no;
    const { itemId = null, kind = null, courseId = null } = asOpts(sel);
    const t = at === undefined ? now() : at;
    if (!isTime(t) || (courseId != null && !isStr(courseId))) return fail('bad_args');
    let row;
    if (itemId != null) {
      if (!isPosInt(itemId)) return fail('bad_args');
      row = ownedItem(holderId, itemId);
      if (!row || row.place !== 'bag') return fail('no_item');
    } else {
      const want = itemById(kind);
      if (!want || want.category !== 'book') return fail('bad_args');
      row = q.bagKind.get(holderId, want.id);
      if (!row) return fail('no_item', { kind: want.id });
    }
    const item = itemById(row.kind);
    if (!item || item.category !== 'book') return fail('no_use', { reason: 'not_book' });
    let target;
    if (typeof item.courseId === 'string') {
      // A course Skill Book counts for its own course only, when that course is readable now (bookTargets' rule);
      // otherwise the reason says why. A read never enrols.
      if (courseId != null && courseId !== item.courseId) return fail('not_target', { courseId, deptId: item.deptId, kind: item.id });
      const h = liveHolder(holderId);
      const reason = courseBookRefusal({
        course: lookupCourse(item.courseId),
        completed: completedOf(holderId),
        declared: !!validDepartmentId(h?.department),
        enrolled: q.enrolAll.all(holderId).map((e) => e.course_id),
        load: Number(q.enrolLoad.get(holderId).n),
      });
      if (reason) return fail('not_readable', { reason, courseId: item.courseId, deptId: item.deptId, kind: item.id });
      const read = Math.min(BOOKS_PER_COURSE, booksRead(holderId, item.courseId));
      target = { courseId: item.courseId, books: read, full: read >= BOOKS_PER_COURSE };
    } else {
      const targets = targetsFor(holderId, item.deptId);
      if (!targets.length) {
        // A declared holder with a full plan: the client says to drop a course (`full`).
        const full = validDepartmentId(liveHolder(holderId)?.department) && Number(q.enrolLoad.get(holderId).n) >= MAX_ENROLLED;
        return fail('no_course', { deptId: item.deptId, kind: item.id, ...(full ? { full: true } : {}) });
      }
      if (courseId != null) {
        target = targets.find((x) => x.courseId === courseId);
        if (!target) return fail('not_target', { courseId, deptId: item.deptId, kind: item.id });
      } else {
        target = defaultBookTarget(targets) || targets[0];
      }
    }
    if (target.full) return fail('course_full', { courseId: target.courseId, deptId: item.deptId, kind: item.id });
    ensureWalletRow(holderId);
    ledger(holderId, 'read', { itemKind: row.kind, qty: -1, itemId: Number(row.id), note: target.courseId, at: t });
    takeFrom(row, 1);
    const books = target.books + 1;
    q.progSet.run(holderId, target.courseId, books);
    // The first-time guide ends at the second book read (or Done / Skip, econ_guide_done).
    if (!q.guideHas.get(holderId)) {
      const reads = Number(db.prepare("SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'read' AND note IS NOT NULL").get(holderId).n);
      if (reads >= 2) q.guideIns.run(holderId, t);
    }
    bump(holderId);
    const outer = readRewards;
    readRewards = { holder: holderId, paid: new Map() };
    let completed;
    try {
      completed = yearStore.completeCoursesInTx(holderId, t).map((c) => {
        const reward = readRewards.paid.get(c.courseId);
        return reward ? { ...c, reward } : c;
      });
    } finally {
      readRewards = outer;
    }
    try { petHooks?.onBookReadInTx?.(holderId, { kind: row.kind, courseId: target.courseId, at: t }); } catch { /* pet hook never rolls back book read */ }
    return {
      ok: true, kind: row.kind, deptId: item.deptId, courseId: target.courseId, books, booksPerCourse: passAt(target.courseId),
      bound: Number(row.bound) === 1, completed,
    };
  }

  /**
   * A counted lesson's books, inside YEAR's session transaction, before YEAR writes the session row: LESSON_BOOKS
   * bound Skill Books of the lesson's own course (`book.<courseId>`), any live holder (declared or not). `n` = the
   * course's recorded sessions + 1, so the note '<courseId>#<n>' names exactly this lesson and a second call for it grants nothing.
   * Always lands (system placement: Pending when the bag is full).
   */
  function lessonBooksBody(holderId, courseId, at) {
    const no = holderRefusal(holderId);
    if (no) return no;
    const course = isStr(courseId) ? lookupCourse(courseId) : null;
    const t = at === undefined ? now() : at;
    if (!course || !isTime(t)) return fail('bad_args');
    const book = courseBookId(course.id);
    if (!book) return fail('bad_args');
    const n = Number(q.sessionsOfCourse.get(holderId, course.id)?.n || 0) + 1;
    const note = `${course.id}#${n}`;
    if (q.ledgerHasKindNote.get(holderId, 'lesson_books', note)) return { ok: true, granted: false, reason: 'paid' };
    const g = grantBody(holderId, book, LESSON_BOOKS, { bound: true, ledgerKind: 'lesson_books', note, system: true, at: t });
    return g.ok
      ? { ok: true, granted: true, kind: book, qty: LESSON_BOOKS, courseId: course.id, deptId: course.deptId, note, ledgerId: g.ledgerId, pending: g.pending }
      : g;
  }

  /**
   * A counted lesson puts its course on a declared holder's plan when it can (inside YEAR's session transaction, the
   * book rule only): through the one enrolment writer, at the lesson's time, with its refill; the course's prerequisite
   * finished, the course unfinished, no other course of the department enrolled, fewer than MAX_ENROLLED. When it
   * cannot (the plan full, for one) nothing is enrolled and the lesson still counts. -> { ok, enrolled: courseId | null, reason? }
   */
  function lessonEnrolBody(holderId, courseId, at) {
    const no = holderRefusal(holderId);
    if (no) return no;
    const course = isStr(courseId) ? lookupCourse(courseId) : null;
    const t = at === undefined ? now() : at;
    if (!course || !isTime(t)) return fail('bad_args');
    if (!validDepartmentId(liveHolder(holderId)?.department)) return { ok: true, enrolled: null, reason: 'undeclared' };
    if (q.enrolGet.get(holderId, course.id)) return { ok: true, enrolled: null, reason: 'already' };
    const rule = enrolRule(holderId, course, false);
    if (rule) return { ok: true, enrolled: null, reason: rule };
    ensureWalletRow(holderId);
    enrolWrite(holderId, course.id, true, t);
    return { ok: true, enrolled: course.id };
  }

  /** The first-time guide is done for this holder (idempotent: a second call changes nothing). */
  function guideDoneBody(holderId) {
    const no = holderRefusal(holderId);
    if (no) return no;
    if (q.guideHas.get(holderId)) return { ok: true, done: true, already: true };
    ensureWalletRow(holderId);
    q.guideIns.run(holderId, now());
    bump(holderId);
    return { ok: true, done: true };
  }

  /** Set a holder's books for a course with a `progress` ledger row '<courseId> <delta> <why>' (no row when unchanged). */
  function setProgress(holderId, courseId, books, why, at, extra = {}) {
    const prev = booksRead(holderId, courseId);
    if (books === prev) return 0;
    if (books > 0) q.progSet.run(holderId, courseId, books);
    else db.prepare('DELETE FROM econ_progress WHERE holder = ? AND course_id = ?').run(holderId, courseId);
    ledger(holderId, 'progress', { ...extra, note: `${courseId} ${books - prev} ${why}`, at });
    return books - prev;
  }

  /**
   * The course unread passes of a department convert to at launch: the declared holder's enrolled unfinished
   * course of it; for an undeclared holder YEAR's next course of it. Unlocked only (prerequisite finished). -> id | null
   */
  function passTarget(holderId, department, deptId, done) {
    const list = coursesForDepartment(deptId, catalogOpts);
    const unlocked = (c) => c && !done.has(c.id) && (!c.prereq || done.has(c.prereq));
    if (validDepartmentId(department)) {
      for (const e of q.enrolAll.all(holderId)) {
        const c = lookupCourse(e.course_id);
        if (c && c.deptId === deptId && unlocked(c)) return c.id;
      }
      return null;
    }
    const sessions = new Map(q.sessCountsOf.all(holderId).map((r) => [r.course_id, Number(r.n)]));
    const next = selectNextDepartmentCourse(list, done, (cid) => sessions.get(cid) || 0, null);
    return unlocked(next) ? next.id : null;
  }

  /**
   * The launch pass of books read per course, in the caller's transaction (the attach's final one), never with the
   * dormant gate (the caller does not run it then). Two parts:
   * - once (econ_meta progress_launch_at), a snapshot of YEAR's data as rows, for every live holder:
   *   1. a finished course (a YEAR completion row) gets BOOKS_PER_COURSE;
   *   2. an unfinished course gets min(BOOKS_PER_COURSE, 5 × its counted sessions);
   *   holders with any `read` ledger row get the guide marked done;
   * - at every call, the class passes still held (the launch's, or ones read while the gate was on later):
   *   3. unread passes of a department give +5 each to passTarget(), stopping at BOOKS_PER_COURSE; every pass left over
   *      comes back as 1 bound Skill Book of the department (Pending if needed); passes are then 0.
   * 4. YEAR's completion check runs for every holder changed (a course now at BOOKS_PER_COURSE with its prerequisite
   *    finished is completed with every reward, once, through the same path as a read).
   * Every change has its ledger row. A second call converts nothing (no pass is left). Throws on failure.
   */
  function progressLaunchBody() {
    const first = !q.metaGet.get('progress_launch_at');
    const at = now();
    const ids = first
      ? db.prepare(`SELECT id, department FROM holders h WHERE h.merged_into IS NULL AND (
          EXISTS (SELECT 1 FROM course_completions c WHERE c.holder = h.id)
          OR EXISTS (SELECT 1 FROM course_sessions s WHERE s.holder = h.id)
          OR EXISTS (SELECT 1 FROM econ_passes p WHERE p.holder = h.id AND p.n > 0)) ORDER BY h.id`).all()
      : db.prepare(`SELECT id, department FROM holders h WHERE h.merged_into IS NULL
          AND EXISTS (SELECT 1 FROM econ_passes p WHERE p.holder = h.id AND p.n > 0) ORDER BY h.id`).all();
    const out = { ok: true, ran: first, at, holders: 0, passesConverted: 0, passesRefunded: 0, completed: 0 };
    for (const h of ids) {
      const id = Number(h.id);
      const done = completedOf(id);
      let changed = false;
      if (first) {
        for (const cid of [...done].sort()) {
          if (lookupCourse(cid) && booksRead(id, cid) < BOOKS_PER_COURSE) changed = setProgress(id, cid, BOOKS_PER_COURSE, 'passed', at) !== 0 || changed;
        }
        for (const r of q.sessCountsOf.all(id)) {
          const c = lookupCourse(r.course_id);
          if (!c || done.has(c.id)) continue;
          const b = Math.min(BOOKS_PER_COURSE, 5 * Number(r.n));
          if (b > booksRead(id, c.id)) changed = setProgress(id, c.id, b, 'lessons', at) !== 0 || changed;
        }
      }
      for (const p of q.passAll.all(id)) {
        const n = Number(p.n);
        if (!(n > 0)) continue;
        ensureWalletRow(id);
        const target = passTarget(id, h.department, p.dept_id, done);
        let used = 0;
        if (target) {
          let b = booksRead(id, target);
          const start = b;
          while (used < n && b < BOOKS_PER_COURSE) { used++; b = Math.min(BOOKS_PER_COURSE, b + 5); }
          if (used > 0) {
            q.progSet.run(id, target, b);
            ledger(id, 'progress', { dept: p.dept_id, pass: -used, note: `${target} ${b - start} passes`, at });
          }
        }
        const left = n - used;
        if (left > 0) {
          ledger(id, 'pass_refund', { dept: p.dept_id, pass: -left, note: `${p.dept_id} ${left}`, at });
          const book = bookIdFor(p.dept_id);
          if (book) {
            const g = grantBody(id, book, left, { bound: true, ledgerKind: 'pass_refund', note: `${p.dept_id} books`, system: true, at });
            if (!g.ok) throw new Error(`pass refund refused: ${g.code}`);
          }
        }
        out.passesConverted += used;
        out.passesRefunded += left;
        changed = true;
      }
      if (changed) {
        out.holders++;
        q.walletBump.run(id);
        out.completed += yearStore.completeCoursesInTx(id, at).length;
      }
    }
    if (first) {
      db.prepare(`INSERT OR IGNORE INTO econ_guide (holder, at) SELECT DISTINCT l.holder, ? FROM econ_ledger l
        JOIN holders h ON h.id = l.holder AND h.merged_into IS NULL WHERE l.kind = 'read'`).run(at);
      q.metaIns.run('progress_launch_at', String(at));
    }
    return out;
  }

  /**
   * Courses at BOOKS_PER_COURSE (FIRST_CLASS: its course at passAt()) that YEAR has not completed, of live holders, with the prerequisite finished (a merge
   * replayed while ECON was off brings books whose completion runs once ECON's rule is back). In the caller's
   * transaction (the attach's final one): YEAR's completion check for each such holder. -> courses completed
   */
  function completeDueBody() {
    // FIRST_CLASS: its one course is due at passAt() books too; with the switch off the query is the one before it.
    const due = firstClassOn ? '(p.books >= ? OR (p.course_id = ? AND p.books >= ?))' : 'p.books >= ?';
    const args = firstClassOn ? [BOOKS_PER_COURSE, FIRST_CLASS_COURSE_ID, passAt(FIRST_CLASS_COURSE_ID)] : [BOOKS_PER_COURSE];
    const rows = db.prepare(`SELECT DISTINCT p.holder AS holder FROM econ_progress p JOIN holders h ON h.id = p.holder
      AND h.merged_into IS NULL WHERE ${due} AND NOT EXISTS (SELECT 1 FROM course_completions c
      WHERE c.holder = p.holder AND c.course_id = p.course_id) ORDER BY p.holder`).all(...args);
    let completed = 0;
    for (const r of rows) completed += yearStore.completeCoursesInTx(Number(r.holder), now()).length;
    return { ok: true, completed };
  }

  /**
   * A merge's books read (every merge, carried or not, like YEAR's sessions): per course, the guest's books (a course
   * the guest passed counts in full) add to the account's, capped at BOOKS_PER_COURSE; a course the account has passed
   * takes none. The guest's rows go. YEAR's completion check runs after the merge hook. The guide is done for the
   * account when it was done for either. -> true when the account changed
   */
  function mergeProgress(guestId, accountId, t, replay = false) {
    const gDone = completedOf(guestId);
    const aDone = completedOf(accountId);
    const rows = new Map(q.progAll.all(guestId).map((r) => [r.course_id, Number(r.books)]));
    // The guest's passed courses. A merge made with ECON off has already moved them: YEAR deleted the guest's
    // completion rows and wrote the account's at the merge's own time (merged_at), the rule carryBaseline reads too;
    // a guest that read every book of a course had passed it as well.
    for (const [cid, gb] of rows) if (gb >= BOOKS_PER_COURSE) gDone.add(cid);
    if (replay) {
      for (const cid of aDone) if (Number(q.completionAt.get(accountId, cid)?.at) === t) gDone.add(cid);
    }
    for (const cid of gDone) if (lookupCourse(cid)) rows.set(cid, BOOKS_PER_COURSE);
    let changed = false;
    for (const [cid, gb] of [...rows].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      const own = booksRead(guestId, cid);
      if (own > 0) ledger(guestId, 'progress', { note: `${cid} ${-own} merge_out`, counterparty: accountId, at: t });
      // A course the guest passed counts as passed on the account too (BOOKS_PER_COURSE), whether YEAR's merge already
      // completed it there (a merge made with ECON off, replayed) or completes it next: live and replayed merges write
      // the same rows. A guest's partial reads for a course the account passed are dropped.
      if (!lookupCourse(cid) || (aDone.has(cid) && !gDone.has(cid)) || !(gb > 0)) continue;
      const ab = booksRead(accountId, cid);
      const nb = Math.min(BOOKS_PER_COURSE, ab + gb);
      if (nb > ab) {
        q.progSet.run(accountId, cid, nb);
        ledger(accountId, 'progress', { note: `${cid} ${nb - ab} merge`, counterparty: guestId, at: t });
        changed = true;
      }
    }
    q.progDel.run(guestId);
    if (q.guideHas.get(guestId) && Number(q.guideIns.run(accountId, t).changes) > 0) changed = true;
    db.prepare('DELETE FROM econ_guide WHERE holder = ?').run(guestId);
    return changed;
  }

  function wearBody(holderId, itemId, opts) {
    const { allowUnr = false } = asOpts(opts);
    const no = holderRefusal(holderId);
    if (no) return no;
    if (!isPosInt(itemId)) return fail('bad_args');
    const row = ownedItem(holderId, itemId);
    if (!row) return fail('no_item');
    if (row.place === 'worn') return fail('worn');
    if (row.place !== 'bag') return fail('no_item');
    const item = itemById(row.kind);
    if (!item || item.category !== 'wear') return fail('no_use', { reason: 'not_wear' });
    if (isUnrWear(row.kind) && allowUnr !== true) return fail('no_use', { reason: 'unr_only' });
    ensureWalletRow(holderId);
    const vacated = Number(row.slot);
    const old = q.wornAt.get(holderId, item.wearSlot);
    if (old) q.itemToBag.run(null, old.id);
    q.itemToWorn.run(item.wearSlot, row.id);
    if (old) q.itemSlot.run(vacated, old.id);
    bump(holderId);
    return { ok: true, wearSlot: item.wearSlot, kind: row.kind, swapped: old ? Number(old.id) : null };
  }

  function unwearBody(holderId, wearSlot) {
    const no = holderRefusal(holderId);
    if (no) return no;
    if (!isStr(wearSlot)) return fail('bad_args');
    const row = q.wornAt.get(holderId, wearSlot);
    if (!row) return fail('no_item');
    const pages = Number(ensureWalletRow(holderId).bag_pages);
    const occupied = new Set(q.bagAll.all(holderId).map((r) => Number(r.slot)));
    const slot = firstFreeSlot(occupied, pages);
    if (slot < 0) return fail('bag_full');
    q.itemToBag.run(slot, row.id);
    bump(holderId);
    return { ok: true, wearSlot, itemId: Number(row.id), slot };
  }

  function moveBody(holderId, itemId, slot, qty) {
    const no = holderRefusal(holderId);
    if (no) return no;
    if (!isPosInt(itemId)) return fail('bad_args');
    const row = ownedItem(holderId, itemId);
    if (!row) return fail('no_item');
    if (row.place !== 'bag') return fail(row.place === 'worn' ? 'worn' : 'no_item');
    if (!Number.isInteger(slot)) return fail('bad_args');
    const pages = Number(ensureWalletRow(holderId).bag_pages);
    if (slot < 0 || slot >= slotCount(pages)) return fail('bad_slot');
    const have = Number(row.qty);
    const n = qty === undefined ? have : qty;
    if (!isPosInt(n) || n > have) return fail('bad_args');
    const from = Number(row.slot);
    if (slot === from) return { ok: true, itemId: Number(row.id), slot, moved: 0 };
    const target = q.bagAll.all(holderId).find((r) => Number(r.slot) === slot) || null;
    const whole = n === have;
    if (!target) {
      if (whole) {
        q.itemSlot.run(slot, row.id);
        bump(holderId);
        return { ok: true, itemId: Number(row.id), slot, moved: n };
      }
      q.itemQty.run(have - n, row.id);
      const info = q.itemIns.run(holderId, row.kind, n, row.bound, row.bind_contents, 'bag', slot, null, now(), row.origin);
      bump(holderId);
      return { ok: true, itemId: Number(info.lastInsertRowid), from: Number(row.id), slot, moved: n };
    }
    const stack = stackSize(row.kind);
    if (sameStack(target, row.kind, Number(row.bound), Number(row.bind_contents)) && Number(target.qty) < stack) {
      const m = Math.min(n, stack - Number(target.qty));
      q.itemQty.run(Number(target.qty) + m, target.id);
      takeFrom(row, m);
      bump(holderId);
      return { ok: true, itemId: Number(target.id), slot, moved: m };
    }
    if (!whole) return fail('bad_slot');
    // Swap the two rows (park one at NULL first so the unique slot index never sees a duplicate).
    q.itemSlot.run(null, target.id);
    q.itemSlot.run(slot, row.id);
    q.itemSlot.run(from, target.id);
    bump(holderId);
    return { ok: true, itemId: Number(row.id), slot, moved: n, swapped: Number(target.id) };
  }

  function sortBody(holderId) {
    const no = holderRefusal(holderId);
    if (no) return no;
    ensureWalletRow(holderId);
    const bag = q.bagAll.all(holderId);
    // Pack: merge partial stacks of the same (kind, bound, bind_contents), then order by catalogue.
    const groups = new Map();
    for (const r of bag) {
      const key = `${r.kind}|${r.bound}|${r.bind_contents}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(r);
    }
    const keep = [];
    for (const rows of groups.values()) {
      const stack = stackSize(rows[0].kind);
      let total = rows.reduce((s, r) => s + Number(r.qty), 0);
      rows.sort((a, b) => Number(a.id) - Number(b.id));
      for (const r of rows) {
        if (total > 0) {
          const put = Math.min(stack, total);
          total -= put;
          if (put !== Number(r.qty)) q.itemQty.run(put, r.id);
          keep.push({ ...r, qty: put });
        } else {
          q.itemDel.run(r.id);
        }
      }
    }
    keep.sort((a, b) =>
      (CATALOGUE_ORDER.get(a.kind) ?? 1e9) - (CATALOGUE_ORDER.get(b.kind) ?? 1e9)
      || Number(a.bound) - Number(b.bound)
      || Number(a.bind_contents) - Number(b.bind_contents)
      || Number(b.qty) - Number(a.qty)
      || Number(a.id) - Number(b.id));
    for (const r of keep) q.itemSlot.run(null, r.id);
    keep.forEach((r, i) => q.itemSlot.run(i, r.id));
    bump(holderId);
    return { ok: true, count: keep.length };
  }

  function destroyBody(holderId, itemId, qty) {
    const no = holderRefusal(holderId);
    if (no) return no;
    if (!isPosInt(itemId)) return fail('bad_args');
    const row = ownedItem(holderId, itemId);
    if (!row) return fail('no_item');
    if (row.place === 'worn') return fail('worn');
    if (row.place !== 'bag') return fail('no_item');
    if (!isPosInt(qty) || qty > Number(row.qty)) return fail('bad_args');
    if (petHooks?.canDestroyInTx) {
      const block = petHooks.canDestroyInTx(holderId, row);
      if (typeof block === 'string' && block) return fail(block);
    }
    // PROF_ERRANDS: a parcel an active errand still needs stays; with the errands module off (or the errand gone) a
    // quest item is destroyed like any other, so a rollback never strands a Bag slot.
    if (itemById(row.kind)?.category === 'quest' && errandActive(holderId, row.kind)) return fail('quest_item');
    ensureWalletRow(holderId);
    ledger(holderId, 'destroy', { itemKind: row.kind, qty: -qty, itemId: Number(row.id) });
    takeFrom(row, qty);
    try { petHooks?.onAfterDestroyInTx?.(holderId, row, now()); } catch { /* pet hook never rolls back destroy */ }
    bump(holderId);
    return { ok: true, kind: row.kind, qty };
  }

  function claimPendingBody(holderId, itemId) {
    const no = holderRefusal(holderId);
    if (no) return no;
    if (!isPosInt(itemId)) return fail('bad_args');
    const row = ownedItem(holderId, itemId);
    if (!row || row.place !== 'pending') return fail('no_item');
    ensureWalletRow(holderId);
    const b = Number(row.bound);
    const bc = Number(row.bind_contents);
    const plan = planPlacement(holderId, row.kind, Number(row.qty), b, bc);
    const moved = Number(row.qty) - plan.pendingQty;
    if (moved <= 0) return fail('bag_full');
    for (const f of plan.fills) q.itemQty.run(f.qty, f.id);
    // The pending row itself takes the first new slot (keeps its id); further new stacks become new rows.
    const newBag = plan.newBag.slice();
    const first = newBag.shift();
    if (first) {
      q.itemToBag.run(first.slot, row.id);
      q.itemQty.run(first.qty, row.id);
      for (const nb of newBag) {
        q.itemIns.run(holderId, row.kind, nb.qty, b, bc, 'bag', nb.slot, null, now(), row.origin);
      }
      if (plan.pendingQty > 0) {
        q.itemIns.run(holderId, row.kind, plan.pendingQty, b, bc, 'pending', null, null, now(), row.origin);
      }
    } else {
      takeFrom(row, moved);
    }
    bump(holderId);
    return { ok: true, kind: row.kind, moved, left: plan.pendingQty };
  }

  function counterSellBody(holderId, kind, qty, dayKey) {
    const no = holderRefusal(holderId);
    if (no) return no;
    const item = itemById(kind);
    if (!item || item.category !== 'book' || !isPosInt(qty) || !isDay(dayKey)) {
      return fail('bad_args');
    }
    const sold = counterOn(holderId, dayKey);
    if (sold + qty > COUNTER.dailyBooks) return fail('daily_cap', { left: Math.max(0, COUNTER.dailyBooks - sold) });
    ensureWalletRow(holderId);
    const bag = q.bagAll.all(holderId).filter((r) => r.kind === kind);
    const free = bag.filter((r) => Number(r.bound) === 0);
    const freeQty = free.reduce((s, r) => s + Number(r.qty), 0);
    if (freeQty < qty) {
      const boundQty = bag.reduce((s, r) => s + Number(r.qty), 0) - freeQty;
      return fail(boundQty > 0 && freeQty + boundQty >= qty ? 'bound' : 'no_item');
    }
    const gain = qty * COUNTER.bookPrice;
    if (gain > silverRoom(holderId)) return fail('silver_cap');
    ledger(holderId, 'counter_sell', { itemKind: kind, qty: -qty, silver: gain, note: dayKey });
    // Take from the smallest stacks first, so the grid keeps its full stacks.
    free.sort((a, b) => Number(a.qty) - Number(b.qty) || Number(b.slot) - Number(a.slot));
    let left = qty;
    for (const r of free) {
      if (left <= 0) break;
      const n = Math.min(left, Number(r.qty));
      takeFrom(r, n);
      left -= n;
    }
    bump(holderId);
    return { ok: true, kind, qty, silver: gain, soldToday: sold + qty };
  }

  function storeBuyBody(holderId, kind, weekKey) {
    const no = holderRefusal(holderId);
    if (no) return no;
    if (!isStr(kind) || !isDay(weekKey)) return fail('bad_args');
    const piece = storeRack(weekKey).find((it) => it.id === kind);
    if (!piece || !isPosInt(piece.storePrice)) return fail('not_in_rack');
    const w = ensureWalletRow(holderId);
    if (Number(w.silver) < piece.storePrice) return fail('not_enough_silver');
    const plan = planPlacement(holderId, kind, 1, 0, 0);
    if (plan.pendingQty > 0) return fail('bag_full');
    const origin = ledger(holderId, 'store_buy', { itemKind: kind, qty: 1, silver: -piece.storePrice });
    applyPlacement(holderId, kind, 0, 0, plan, origin, now());
    bump(holderId);
    return { ok: true, kind, price: piece.storePrice };
  }

  /**
   * WARDROBE: one seasonal piece for its catalogue price (itemById(kind).seasonPrice), unbound, into the Bag. The
   * caller (server/wardrobe) has checked its switch, the sale window and the stall place; the price is never an
   * argument. Like the rack: a purchase never goes to Pending, and the charge, the item and the ledger row commit
   * together (`season_buy`, silver_delta = -price, qty_delta = +1).
   */
  function seasonBuyBody(holderId, kind) {
    const no = holderRefusal(holderId);
    if (no) return no;
    const piece = isStr(kind) ? itemById(kind) : null;
    if (!piece || piece.category !== 'wear' || !isStr(piece.season) || !isPosInt(piece.seasonPrice)) return fail('not_for_sale');
    const w = ensureWalletRow(holderId);
    if (Number(w.silver) < piece.seasonPrice) return fail('not_enough_silver');
    const plan = planPlacement(holderId, kind, 1, 0, 0);
    if (plan.pendingQty > 0) return fail('bag_full');
    const origin = ledger(holderId, 'season_buy', { itemKind: kind, qty: 1, silver: -piece.seasonPrice });
    applyPlacement(holderId, kind, 0, 0, plan, origin, now());
    bump(holderId);
    return { ok: true, kind, price: piece.seasonPrice };
  }

  /**
   * PETS: adopt one Pet Stall companion for its catalogue price into the Bag (never Pending).
   * Charge, item placement and `pet_buy` ledger row commit in one transaction.
   */
  function petBuyBody(holderId, kind, opts) {
    const { bound = false } = asOpts(opts);
    const no = holderRefusal(holderId);
    if (no) return no;
    const price = petShopPriceOf(kind);
    if (price == null) return fail('not_for_sale');
    const w = ensureWalletRow(holderId);
    if (Number(w.silver) < price) return fail('not_enough_silver');
    const b = bound ? 1 : 0;
    const plan = planPlacement(holderId, kind, 1, b, 0);
    if (plan.pendingQty > 0 || !plan.newBag.length) return fail('bag_full');
    const at = now();
    const origin = ledger(holderId, 'pet_buy', { itemKind: kind, qty: 1, silver: -price, at });
    const ins = q.itemIns.run(holderId, kind, 1, b, 0, 'bag', plan.newBag[0].slot, null, at, origin);
    bump(holderId);
    return { ok: true, kind, price, bound: b === 1, itemId: Number(ins.lastInsertRowid) };
  }

  /** PETS: bond an unbound Bag pet seal (`bound = 1`) on first summon. */
  function bindItemBody(holderId, itemId) {
    const no = holderRefusal(holderId);
    if (no) return no;
    if (!isPosInt(itemId)) return fail('bad_args');
    const row = ownedItem(holderId, itemId);
    if (!row || row.place !== 'bag' || !isPetKind(row.kind)) return fail('no_item');
    if (Number(row.bound) !== 1) {
      q.itemBind.run(itemId, holderId);
      bump(holderId);
    }
    return { ok: true, id: Number(row.id), kind: row.kind };
  }

  /** PETS: admin CLI grant of one bound Bag seal (`ledgerKind: 'admin'`, system placement). */
  function petAdminGrantBody(holderId, kind, note) {
    const no = holderRefusal(holderId);
    if (no) return no;
    if (!isPetKind(kind)) return fail('bad_args');
    return grantBody(holderId, kind, 1, {
      bound: true,
      ledgerKind: 'admin',
      note: isStr(note) && note ? note.slice(0, 200) : 'pets grant',
      system: true,
    });
  }

  /**
   * SNOW GOLEM (server/golem): one defeat's reward to one holder, ledger kind golem_reward, note '<dayKey>#<eventId>'.
   * Wolf Bucks are clamped to the room under MAX_SILVER (never a refusal); items use system placement (the Bag, else
   * Pending, even past the Pending soft cap). items: [{ kind, qty?, bound?, bindContents? }] of GOLEM_REWARD_ITEM_KINDS.
   * -> { ok: true, silver, pending, ledgerIds } | { ok: false, code }
   */
  function golemRewardBody(holderId, opts) {
    const { silver = 0, items = [], note = null, at = now() } = asOpts(opts);
    const no = holderRefusal(holderId);
    if (no) return no;
    if (!Number.isInteger(silver) || silver < 0 || silver > 10000 || !Array.isArray(items) || items.length > 4) return fail('bad_args');
    if (!isStr(note) || note.length > 120 || !parseGolemRewardNote(note) || !isTime(at)) return fail('bad_args');
    const seen = new Set(); // one item of a kind per defeat (golem_reward_twice never trips)
    for (const it of items) {
      if (!it || typeof it !== 'object' || !GOLEM_REWARD_ITEM_KINDS.includes(it.kind) || seen.has(it.kind)) return fail('bad_args');
      if (it.qty !== undefined && (!isPosInt(it.qty) || it.qty > 1)) return fail('bad_args');
      seen.add(it.kind);
    }
    ensureWalletRow(holderId);
    const ledgerIds = [];
    let paid = 0;
    const s = Math.max(0, Math.min(silver, silverRoom(holderId)));
    if (s > 0) {
      ledgerIds.push(ledger(holderId, 'golem_reward', { silver: s, note, at }));
      paid = s;
      bump(holderId);
    }
    let pending = 0;
    for (const it of items) {
      const g = grantBody(holderId, it.kind, 1, {
        bound: it.bound === true, bindContents: it.bindContents === true, ledgerKind: 'golem_reward', note, system: true, at,
      });
      if (!g.ok) return g;
      pending += Number(g.pending) || 0;
      ledgerIds.push(g.ledgerId);
    }
    return { ok: true, silver: paid, pending, ledgerIds };
  }

  function pageBuyBody(holderId) {
    const no = holderRefusal(holderId);
    if (no) return no;
    const w = ensureWalletRow(holderId);
    const pages = Number(w.bag_pages);
    if (pages >= MAX_PAGES) return fail('page_max');
    const price = PAGE_PRICES[pages];
    if (Number(w.silver) < price) return fail('not_enough_silver');
    ledger(holderId, 'page_buy', { silver: -price, note: `page ${pages + 1}` });
    if (Number(q.walletPages.run(holderId, pages).changes) !== 1) throw new Error('econ: page race');
    bump(holderId);
    return { ok: true, pages: pages + 1, price };
  }

  /**
   * Another module's Silver sink (the Broom Master, server/broom): burn `silver` from the holder's wallet as one ledger
   * row of kind 'broom' with `note`. Nothing else is written and no other kind is accepted here. -> { ok, silver, ledgerId }
   */
  function spendBody(holderId, silver, opts) {
    const { note = null } = asOpts(opts);
    const no = holderRefusal(holderId);
    if (no) return no;
    if (!isPosInt(silver) || (note != null && !isStr(note))) return fail('bad_args');
    const w = ensureWalletRow(holderId);
    if (Number(w.silver) < silver) return fail('not_enough_silver');
    const ledgerId = ledger(holderId, 'broom', { silver: -silver, note });
    bump(holderId);
    return { ok: true, silver, ledgerId };
  }

  /**
   * QUAD_FUN (server/quadfun): one Wolf Bucks sink of the quadfun module, as ONE ledger row of `ledgerKind`
   * (quadfun_claw | quadfun_food | quadfun_tip) with silver_delta = -silver. A claw play also places its one bound
   * keepsake (`itemKind`, qty 1) in a free Bag slot or an unfilled stack, never Pending: with no room it is refused
   * bag_full before anything is written. Food and tips move no item. -> { ok, silver, kind, ledgerId } | { ok: false, code }
   */
  function quadfunSpendBody(holderId, opts) {
    const { silver, ledgerKind, itemKind = null, qty = itemKind ? 1 : 0, bound = true, note = null, at = now() } = asOpts(opts);
    const no = holderRefusal(holderId);
    if (no) return no;
    if (!QUADFUN_LEDGER_SET.has(ledgerKind) || !isPosInt(silver) || !isTime(at) || (note != null && !isStr(note))) return fail('bad_args');
    if (ledgerKind === 'quadfun_claw') {
      if (!isClawItem(itemKind) || qty !== 1 || bound !== true || silver !== CLAW_COST) return fail('bad_args');
    } else if (itemKind != null || qty !== 0) return fail('bad_args');
    const w = ensureWalletRow(holderId);
    if (Number(w.silver) < silver) return fail('not_enough_silver');
    let plan = null;
    if (itemKind) {
      plan = planPlacement(holderId, itemKind, 1, 1, 0);
      if (plan.pendingQty > 0) return fail('bag_full');
    }
    const ledgerId = ledger(holderId, ledgerKind, { itemKind, qty, silver: -silver, note: note == null ? null : note.slice(0, 120), at });
    if (plan) applyPlacement(holderId, itemKind, 1, 0, plan, ledgerId, at);
    bump(holderId);
    return { ok: true, silver, kind: itemKind, ledgerId };
  }

  /**
   * QUAD_FUN: run one quadfun hook in its own SAVEPOINT inside the open transaction. A throw rolls back only what the
   * hook wrote and answers `fallback`; the task, lesson, merge or forget around it stands.
   */
  function quadfunHook(fn, fallback = null) {
    if (!db.isTransaction) return fallback;
    const sp = `econ_qf_${++spSeq}`;
    try { db.exec(`SAVEPOINT ${sp}`); } catch { return fallback; }
    try {
      const r = fn();
      db.exec(`RELEASE ${sp}`);
      return r;
    } catch {
      try { db.exec(`ROLLBACK TO ${sp}`); db.exec(`RELEASE ${sp}`); } catch { /* the transaction is gone */ }
      return fallback;
    }
  }

  /** QUAD_FUN: the churro's XP deed of one grant, `key` fixed by this store, xp capped by the base grant; 0 WB, 0 credits. */
  function quadfunXpDeed(holderId, key, xp, baseXp, at) {
    if (!Number.isInteger(xp) || xp <= 0 || xp > foodStudyXpBonus(baseXp)) return 0;
    const d = yearStore.grantDeedInTx(holderId, key, xp, 0, at);
    return d?.granted ? (Number.isFinite(Number(d.xp)) ? Number(d.xp) : xp) : 0;
  }

  /** Enrolment rules shared by enrol and merge; null when the course may be enrolled. */
  /**
   * The one writer of econ_enrol: adds (insert or ignore) or removes one row and, for a live holder, tops
   * the open tasks up in the same transaction, so every enrolment change (an enrol, a drop, a completion's unenrol, the
   * settle's cleanup, a merge's carried row, the grandfather pass) refills. A batch (the settle's cleanup, a merge's
   * enrolment, the grandfather pass) passes `refill: false` for each row and refills once at its end, after every stale
   * row is gone (G3: a refill between two removals would draw tasks from a row about to go). A merging guest
   * (merged_into set) gets no tasks: its open tasks are not merged. A refill that is refused throws.
   * -> true when a row changed
   */
  function enrolWrite(holderId, courseId, add, at = now(), { refill = true } = {}) {
    const changed = add
      ? Number(q.enrolGrand.run(holderId, courseId, at).changes) > 0
      : Number(q.enrolDel.run(holderId, courseId).changes) > 0;
    if (!changed) return false;
    bump(holderId);
    if (refill) refillLive(holderId);
    return true;
  }

  /**
   * A refill is never run where it is asked for. It marks the holder, and the transaction's last step
   * before its COMMIT (YEAR's tx() beforeCommit, registered below) tops every marked holder's open tasks up against the
   * final enrolments, completions and department of that transaction, once. So a YEAR transaction that completes two
   * courses (one place quest), or a fourth session that completes the course it counts for, never issues a task for a
   * course it finishes later in the same transaction. A rollback drops the marks.
   */
  const refillMarks = new Set();
  // What runs only once the transaction committed (a metric), dropped on a rollback.
  const commitQueue = [];
  function afterCommit(fn) {
    if (db.isTransaction) commitQueue.push(fn);
    else { try { fn(); } catch { /* never fails the caller */ } }
  }
  function runCommitQueue() {
    const fns = commitQueue.splice(0);
    for (const fn of fns) { try { fn(); } catch { /* never fails the caller */ } }
  }
  const mergeBrought = new Map(); // account -> courses YEAR completed inside the merge running now (carryBaseline)
  // account -> the guest ECON merged into it in this transaction: YEAR's completion check after its merge hook (the
  // books the guest brought) is still that merge's. Cleared at the commit and on a rollback.
  const mergedNow = new Map();
  function refillLive(holderId) {
    if (isPosInt(holderId)) refillMarks.add(Number(holderId));
  }

  /** The before-commit step: top up each marked live holder (a merged or deleted one is skipped); a refusal throws. */
  function flushRefills() {
    while (refillMarks.size) {
      const ids = [...refillMarks].sort((a, b) => a - b);
      refillMarks.clear();
      for (const id of ids) {
        const h = q.holder.get(id);
        if (!h || h.merged_into != null) continue;
        const f = fillTasksBody(id, now());
        if (!f?.ok) throw new Error(`econ: task refill refused: ${f?.code || 'internal'}`);
      }
    }
  }

  /**
   * YEAR is running a guest merge into this account right now: a guest YEAR marked merged into it that
   * ECON has not recorded. While ECON is attached no merge is pending (every one runs in YEAR's transaction, and ECON
   * attaches only after replaying every ECON-off merge), so this is exactly the merge in progress; no guest row is read
   * and no time is compared. Reads only.
   */
  function inYearMerge(holderId) {
    return isPosInt(holderId) && (mergedNow.has(Number(holderId)) || !!q.pendingOne.get(holderId));
  }

  /** The guest of the merge YEAR is running into this account (inYearMerge), or null. Reads only. */
  function mergingGuest(holderId) {
    if (!isPosInt(holderId)) return null;
    if (mergedNow.has(Number(holderId))) return mergedNow.get(Number(holderId));
    const r = q.pendingOne.get(holderId);
    return r ? Number(r.ok) : null;
  }

  function enrolRule(holderId, course, grandfathered) {
    // A grandfathered course stays attendable without a major (spec 6.6); every other enrolment needs one.
    if (!grandfathered && !validDepartmentId(liveHolder(holderId)?.department)) return 'needs_major';
    if (q.compHas.get(holderId, course.id)) return 'course_already_completed';
    if (course.prereq && !q.compHas.get(holderId, course.prereq)) return 'prereq_required';
    for (const e of q.enrolAll.all(holderId)) {
      if (e.course_id !== course.id && lookupCourse(e.course_id)?.deptId === course.deptId) return 'dept_enrolled';
    }
    if (!grandfathered && Number(q.enrolLoad.get(holderId).n) >= MAX_ENROLLED) return 'load_full';
    return null;
  }

  function enrolBody(holderId, courseId) {
    const no = holderRefusal(holderId);
    if (no) return no;
    const course = isStr(courseId) ? lookupCourse(courseId) : null;
    if (!course) return fail('bad_args');
    if (q.enrolGet.get(holderId, courseId)) return { ok: true, courseId, already: true };
    // Grandfathering is the holder's econ_grandfather row (spec 6.6), so a dropped grandfathered course re-enrols as one.
    const grandfathered = !!q.grandHas.get(holderId, courseId);
    const rule = enrolRule(holderId, course, grandfathered);
    if (rule) return fail(rule);
    ensureWalletRow(holderId);
    enrolWrite(holderId, courseId, true);
    return { ok: true, courseId, grandfathered };
  }

  function unenrolBody(holderId, courseId) {
    const no = holderRefusal(holderId);
    if (no) return no;
    if (!isStr(courseId)) return fail('bad_args');
    if (!q.enrolGet.get(holderId, courseId)) return fail('not_enrolled');
    ensureWalletRow(holderId);
    enrolWrite(holderId, courseId, false);
    return { ok: true, courseId };
  }

  /** Paid task bonuses already used on the Reno day `dayKey` (claims that day; spec D2). */
  /** A Reno day's count a merged guest brought (spec 6.1); `what` is 'tasks' or 'counter'. */
  function mergedCount(holderId, what, dayKey) {
    const prefix = `${what} ${dayKey} `;
    return Number(q.mergedCount.get(prefix.length + 1, holderId, `${prefix}%`)?.n || 0);
  }

  /** Task claims of a Reno day: the holder's own, plus those of guests merged into it that day (spec 6.1). */
  function claimsOn(holderId, dayKey) {
    return Number(q.taskClaimsOn.get(holderId, `${dayKey}#`, `${dayKey}$`)?.n || 0) + mergedCount(holderId, 'tasks', dayKey);
  }

  /** Counter books sold on a Reno day: the holder's own, plus those of guests merged into it that day (spec 6.1). */
  function counterOn(holderId, dayKey) {
    return Number(q.counterToday.get(holderId, dayKey)?.n || 0) + mergedCount(holderId, 'counter', dayKey);
  }

  /** ms until the holder may claim the next task at `at` (0 = now; spec D1, TASK_MIN_GAP_MS). */
  function taskWait(holderId, at) {
    const last = q.wallet.get(holderId)?.last_task_at;
    if (last == null || !isTime(Number(last))) return 0;
    const due = Number(last) + TASK_MIN_GAP_MS;
    if (at >= due) return 0;
    // A clock that went backwards still waits at most one full gap.
    return Math.min(TASK_MIN_GAP_MS, Math.max(1, due - at));
  }

  /**
   * Bring the holder's open tasks up to OPEN_TASKS (spec D1): declared holders with at least one enrolled course
   * only. Open tasks are kept as they are (also after a drop); new ones come from nextTasks() with the holder's seq.
   */
  function fillTasksBody(holderId, at) {
    const no = holderRefusal(holderId);
    if (no) return no;
    const t = at === undefined ? now() : at;
    if (!isTime(t)) return fail('bad_args');
    if (!validDepartmentId(liveHolder(holderId).department)) return { ok: true, added: 0 };
    const deptIds = [];
    for (const e of q.enrolAll.all(holderId)) {
      const c = lookupCourse(e.course_id);
      if (c && !deptIds.includes(c.deptId)) deptIds.push(c.deptId);
    }
    const open = q.taskAll.all(holderId);
    if (!deptIds.length || open.length >= OPEN_TASKS) return { ok: true, added: 0 };
    const w = ensureWalletRow(holderId);
    const seq = Number(w.task_seq);
    const fresh = nextTasks({ holderId, seq, deptIds, open, count: OPEN_TASKS - open.length });
    if (!fresh.length) return { ok: true, added: 0 };
    for (const n of fresh) q.taskIns.run(holderId, n.seq, n.defId, n.deptId, n.place, t);
    if (Number(q.walletSeq.run(fresh[fresh.length - 1].seq, holderId, seq).changes) !== 1) throw new Error('econ: task seq race');
    bump(holderId);
    return { ok: true, added: fresh.length };
  }

  /**
   * Claim the open task `seq` (spec D1, D2): at least TASK_MIN_GAP_MS after the holder's last claim, TASK_DWELL_MS
   * after a recorded arrival. Every claim gives TASK_REWARD.chests (a new claim may not start a Pending row past
   * the soft cap); the first TASK_BONUS_PER_DAY claims of a Reno day also give TASK_REWARD.silver (XP is the server's,
   * after the commit, from the returned `xp`). The task row goes and a new task fills its place in the same step.
   */
  function claimTaskBody(holderId, seq, at) {
    const no = holderRefusal(holderId);
    if (no) return no;
    if (!isSeq(seq) || !isTime(at)) return fail('bad_args');
    const t = q.taskGet.get(holderId, seq);
    if (!t) return fail('no_task');
    const wait = taskWait(holderId, at);
    if (wait > 0) return fail('task_too_soon', { retryMs: wait });
    // Fails closed: a recorded arrival is needed; the dwell counts from the later of the arrival and the task's creation
    //, so an arrival recorded before the task existed (a clock set back) counts from the creation instead of
    // never counting. The tick moves an arrival or creation later than now back to now (clampTaskTimesInTx), so a
    // player who stays at the place can always claim once the dwell has passed.
    const arrived = typeof t.arrived_at === 'number' ? t.arrived_at : null;
    if (!isTime(arrived) || !(at - Math.max(arrived, Number(t.created)) >= TASK_DWELL_MS)) return fail('too_soon_at_place');
    const dayKey = renoDayKey(at);
    const bonus = claimsOn(holderId, dayKey) < TASK_BONUS_PER_DAY;
    const deedKey = bonus ? `e:t:${holderId}:${seq}` : null;
    // A paid claim's note also names its XP deed (audit); the deed commits in the same transaction (spec 9/10).
    const g = grantBody(holderId, 'chest.book', TASK_REWARD.chests, {
      ledgerKind: 'task_reward', silver: bonus ? TASK_REWARD.silver : 0, note: bonus ? `${dayKey}#${seq} ${deedKey}` : `${dayKey}#${seq}`,
      system: false, at,
    });
    if (!g.ok) return g;
    q.walletTasks.run(holderId);
    q.walletLastTask.run(at, holderId);
    if (Number(q.taskDel.run(holderId, seq).changes) !== 1) throw new Error('econ: task race');
    refillLive(holderId); // its place is filled before the commit (H1)
    // The bonus XP deed (YEAR) commits in this same transaction (spec 9/10): a deed YEAR cannot write throws, so the
    // whole claim rolls back (no chest, no Wolf Bucks, no ledger row, no req) and can be made again. The key is new per
    // claim (claiming holder and seq); YEAR's merge copies it to the account with the guest's other deeds. A key already
    // there (it cannot be, short of a bug) is kept, never granted twice. deedKey is stored with the result (audit), never
    // sent to clients; a replay answers from the stored result and grants nothing.
    if (bonus) {
      const d = yearStore.grantDeedInTx(holderId, deedKey, TASK_REWARD.xp, 0, at);
      if (!d?.granted && (d?.retired || !q.deedHas.get(holderId, deedKey))) {
        throw new Error(`econ: task XP deed not written (${d?.retired ? 'retired' : 'refused'})`);
      }
    }
    let petSilver = 0;
    let petXp = 0;
    if (petHooks?.onTaskClaimInTx) {
      try {
        petHooks.onTaskClaimInTx(holderId, {
          seq,
          dayKey,
          paid: bonus,
          at,
          creditBonus: (wb, note) => {
            if (!bonus || !Number.isInteger(wb) || wb < 1 || wb > PET_MAX_TASK_WB) return 0;
            const room = silverRoom(holderId);
            if (room <= 0) return 0;
            const take = Math.min(wb, room);
            const c = creditSilver(holderId, 'pet_bonus', take, isStr(note) ? note.slice(0, 120) : null, at);
            petSilver += c.silver;
            return c.silver;
          },
          grantDeed: (key, xp) => {
            if (!bonus || !isStr(key) || !Number.isInteger(xp) || xp <= 0) return { granted: false };
            const d = yearStore.grantDeedInTx(holderId, key, xp, 0, at);
            if (d?.granted) petXp += d.xp || 0;
            return d || { granted: false };
          },
        });
      } catch { /* pet hook never rolls back task claim */ }
    }
    // QUAD_FUN: the churro's +5% study XP on a paid claim (XP only: a YEAR deed, 0 WB, 0 credits), in its own savepoint.
    let qfXp = 0;
    if (bonus && quadfunHooks?.onTaskClaimInTx) {
      const key = `qf:xp:t:${holderId}:${seq}`;
      qfXp = quadfunHook(() => {
        let got = 0;
        quadfunHooks.onTaskClaimInTx(holderId, {
          seq, dayKey, paid: true, at, baseXp: TASK_REWARD.xp,
          grantXp: (xp) => { if (got) return 0; got = quadfunXpDeed(holderId, key, xp, TASK_REWARD.xp, at); return got; },
        });
        return got;
      }, 0);
    }
    return {
      ok: true, taskId: seq, chest: TASK_REWARD.chests, silver: g.silver, xp: bonus ? TASK_REWARD.xp : 0,
      pending: g.pending > 0 ? 1 : 0, deedKey,
      ...(petSilver ? { petSilver } : {}),
      ...(petXp ? { petXp } : {}),
      ...(qfXp ? { qfXp } : {}),
    };
  }

  /**
   * A Book Chest for one counted class session (spec D3), inside YEAR's session transaction, before YEAR writes the
   * session row: `n` = the course's recorded sessions + 1, so the note '<courseId>#<n>' names exactly this session
   * and a second call for it grants nothing. Declared holders only; always lands (system placement: Pending if needed).
   */
  function sessionChestBody(holderId, courseId, at) {
    const no = holderRefusal(holderId);
    if (no) return no;
    const course = isStr(courseId) ? lookupCourse(courseId) : null;
    const t = at === undefined ? now() : at;
    if (!course || !isTime(t)) return fail('bad_args');
    if (!validDepartmentId(liveHolder(holderId).department)) return { ok: true, granted: false, reason: 'undeclared' };
    const n = Number(q.sessionsOfCourse.get(holderId, course.id)?.n || 0) + 1;
    const note = `${course.id}#${n}`;
    if (q.ledgerHasKindNote.get(holderId, 'session_chest', note)) return { ok: true, granted: false, reason: 'paid' };
    const g = grantBody(holderId, 'chest.book', SESSION_CHEST.chests, { ledgerKind: 'session_chest', note, system: true, at: t });
    return g.ok ? { ok: true, granted: true, note, ledgerId: g.ledgerId, pending: g.pending } : g;
  }

  function starterBody(holderId) {
    const no = holderRefusal(holderId);
    if (no) return no;
    // Paid status comes from this holder's own rows (zero-delta markers included: a carrying merge writes one, 6.1).
    // Callers are a declaration ECON saw (onDeclaredInTx) and the launch snapshot (ownSettleBody).
    if (q.ledgerHasKind.get(holderId, 'starter')) return { ok: true, granted: false };
    const g = grantBody(holderId, 'chest.book', STARTER_GRANT.chests, {
      ledgerKind: 'starter', silver: STARTER_GRANT.silver, system: true,
    });
    return g.ok ? { ok: true, granted: true, chests: STARTER_GRANT.chests, silver: g.silver } : g;
  }

  /** The created time is read from YEAR's holders row; a second argument from older callers is ignored. */
  function welcomeBody(holderId) {
    const no = holderRefusal(holderId);
    if (no) return no;
    if (!welcomeEligible(holderId)) return { ok: true, granted: false };
    if (q.ledgerHasKind.get(holderId, 'welcome')) return { ok: true, granted: false };
    const c = creditSilver(holderId, 'welcome', WELCOME_SILVER, null, now());
    return { ok: true, granted: true, silver: c.silver };
  }

  /**
   * SEASON (server/season): the Wolf Bucks of one Christmas Gift, once per holder and note ('santa <Reno day>'). At
   * most GIFT_MAX_WB; pays what fits under MAX_SILVER. A note already paid answers granted: false with the amount its
   * ledger row carries, so the caller tells the player what was really paid.
   */
  function seasonGiftBody(holderId, silver, note) {
    const no = holderRefusal(holderId);
    if (no) return no;
    if (!Number.isInteger(silver) || silver < 1 || silver > GIFT_MAX_WB) return fail('bad_args');
    if (!isStr(note) || note.length > 32) return fail('bad_args');
    const paid = q.seasonGiftPaid.get(holderId, note);
    if (paid) return { ok: true, granted: false, silver: Number(paid.silver_delta) };
    const c = creditSilver(holderId, 'season_gift', silver, note, now());
    return { ok: true, granted: true, silver: c.silver, ledgerId: c.ledgerId };
  }

  /**
   * The UNR welcome (v1), in the join's transaction. ECON-first marker: the account's `unr_welcome`
   * ledger row (an account holder is one pid, YEAR's holders.pid is unique). With chat's flag pending and no marker,
   * 100 Wolf Bucks and the marker; with the marker, nothing. Only a live signed-in account; a guest never.
   * -> { ok: true, granted, marker, silver } (never a refusal: its savepoint keeps what it wrote)
   */
  function unrWelcomeBody(holderId, pending) {
    const id = holderIdentity(holderId);
    if (!id || id.kind !== 'account' || id.retired || !id.pid || holderRefusal(holderId)) return { ok: true, granted: false, marker: false, silver: 0 };
    if (q.ledgerHasKind.get(holderId, 'unr_welcome')) return { ok: true, granted: false, marker: true, silver: 0 };
    if (pending !== true) return { ok: true, granted: false, marker: false, silver: 0 };
    const c = creditSilver(holderId, 'unr_welcome', UNR_WELCOME_SILVER, null, now());
    return { ok: true, granted: true, marker: true, silver: c.silver };
  }

  /**
   * The UNR Verification Chest, in the join's transaction. ECON-first marker: the account's `unr_chest` ledger row.
   * With chat's flag pending and no marker, grants 1 bound `chest.unr` (with `bindContents: true`, system placement
   * so Pending catches a full Bag) and writes the marker; with the marker, nothing. Only a live signed-in account;
   * a guest never. -> { ok: true, granted, marker, pending }
   */
  function unrChestBody(holderId, pending) {
    const id = holderIdentity(holderId);
    if (!id || id.kind !== 'account' || id.retired || !id.pid || holderRefusal(holderId)) {
      return { ok: true, granted: false, marker: false, pending: 0 };
    }
    if (q.ledgerHasKind.get(holderId, 'unr_chest')) {
      return { ok: true, granted: false, marker: true, pending: 0 };
    }
    if (pending !== true) {
      return { ok: true, granted: false, marker: false, pending: 0 };
    }
    const g = grantBody(holderId, UNR_CHEST_ID, 1, {
      bound: true, bindContents: true, ledgerKind: 'unr_chest', system: true, at: now(),
    });
    if (!g.ok) return { ok: true, granted: false, marker: false, pending: 0 };
    return { ok: true, granted: true, marker: true, pending: g.pending, ledgerId: g.ledgerId };
  }

  function courseRewardBody(holderId, courseId, at) {
    const no = holderRefusal(holderId);
    if (no) return no;
    if (!isStr(courseId) || !lookupCourse(courseId) || (at !== undefined && !isTime(at))) return fail('bad_args');
    ensureWalletRow(holderId);
    // The completed course's row goes; tasks refill only after every stale row is gone, at the very end:
    // inside a merge, at the end of the merge step (mergeStepBody, after both holders' own settles);
    // otherwise here, after any other completed course's row (normally none: the F1 settle ran first) is gone too.
    enrolWrite(holderId, courseId, false, now(), { refill: false });
    const inMerge = inYearMerge(holderId);
    if (!inMerge) {
      for (const r of q.enrolDone.all(holderId)) enrolWrite(holderId, r.course_id, false, now(), { refill: false });
      refillLive(holderId);
    }
    // Once per course, from this holder's own rows (zero-delta markers included).
    if (q.ledgerHasKindNote.get(holderId, 'course_reward', courseId)) return { ok: true, granted: false };
    // A completion YEAR writes on the account inside the merge it is running (a guest merged into it that ECON
    // has not recorded, which while ECON is on is only the merge in progress) is one the merge brought (merges carry,
    // they do not derive): not paid. The carrying guest's own paid reward arrives with its assets and its
    // marker; otherwise `econ report` lists it.
    // With books read per course, a completion inside the merge that the merging guest had not passed itself, reached by
    // the books read (the two holders' reads together reach BOOKS_PER_COURSE), is a new completion, seen now: it is paid
    // like any other. One the guest had passed is the guest's, and one by the sessions rule is the merge's, as before.
    const guest = inMerge ? mergingGuest(holderId) : null;
    // (FIRST_CLASS: its course reaches it at passAt(), the number YEAR's completion used.)
    const newByBooks = guest != null && !q.compHas.get(guest, courseId) && booksRead(holderId, courseId) >= passAt(courseId);
    if (inMerge && !newByBooks) {
      if (mergedNow.has(Number(holderId))) {
        // After ECON's merge step (YEAR's check of the books the guest brought): carryBaseline has run, so a guest's
        // pre-launch completion becomes the account's baseline row here.
        if (q.baselineHas.get(guest, courseId)) q.baselineIns.run(holderId, courseId);
      } else {
        // Which completions this merge brought the account (carryBaseline reads it at the end of the merge step).
        if (!mergeBrought.has(holderId)) mergeBrought.set(holderId, new Set());
        mergeBrought.get(holderId).add(courseId);
      }
      return { ok: true, granted: false, merged: true };
    }
    const g = grantBody(holderId, 'box.wear', COURSE_REWARD.boxes, {
      ledgerKind: 'course_reward', silver: COURSE_REWARD.silver, note: courseId, system: true,
    });
    if (g.ok && readRewards?.holder === holderId) readRewards.paid.set(courseId, { silver: g.silver, boxes: COURSE_REWARD.boxes });
    if (g.ok && petHooks?.onCourseRewardInTx) {
      try {
        const dropAt = at === undefined ? now() : at;
        petHooks.onCourseRewardInTx(holderId, {
          courseId,
          at: dropAt,
          grantPetDrop: (dropKind, dropBind, note) => {
            if (!isPetKind(dropKind)) return false;
            const b = dropBind ? 1 : 0;
            const plan = planPlacement(holderId, dropKind, 1, b, 0);
            const origin = ledger(holderId, 'pet_drop', { itemKind: dropKind, qty: 1, note: note || `course:${courseId}`, at: dropAt });
            applyPlacement(holderId, dropKind, b, 0, plan, origin, dropAt);
            bump(holderId);
            return true;
          },
        });
      } catch { /* pet hook never rolls back course reward */ }
    }
    return g.ok ? { ok: true, granted: true, courseId, boxes: COURSE_REWARD.boxes, silver: g.silver } : g;
  }

  /**
   * First-10-min starter (docs/designs/first-10-min-quickwins.md, item #10): NEVADAFIT_STARTER_WB once per player, paid
   * inside YEAR's grantDeed transaction when it newly writes the deed 'q:<NEVADAFIT_QUEST_ID>' while ECON is attached and
   * launched. A deed written before launch or while ECON was off is never paid later (YEAR writes a deed once).
   * Once per holder and quest from this holder's own rows (a carrying merge's zero-delta marker included, as for
   * course_reward). Clamped to the room under MAX_SILVER; a full wallet still writes the (0) row, so it closes.
   * -> { ok: true, granted, silver } | { ok: false, silver: 0, code }
   */
  function questRewardBody(holderId, questId, at) {
    if (questId !== NEVADAFIT_QUEST_ID) return { ok: true, granted: false, silver: 0 };
    if (!launched()) return { ok: false, silver: 0, code: 'not_launched' };
    const no = holderRefusal(holderId);
    if (no) return { ...no, silver: 0 };
    const t = at === undefined ? now() : at;
    if (!isTime(t)) return { ...fail('bad_args'), silver: 0 };
    if (q.ledgerHasKindNote.get(holderId, 'quest_reward', questId)) return { ok: true, granted: false, silver: 0 };
    ensureWalletRow(holderId);
    const amount = Math.max(0, Math.min(NEVADAFIT_STARTER_WB, silverRoom(holderId)));
    ledger(holderId, 'quest_reward', { silver: amount, note: questId, at: t });
    bump(holderId);
    return { ok: true, granted: true, silver: amount };
  }

  /** ECON has launched: the launch snapshot was taken (econ_launch_at), by the first attach that completed. */
  function launched() {
    return q.metaGet.get('econ_launch_at') != null;
  }

  /**
   * The launch snapshot, in the caller's transaction (the server: its attach's last fallible step, with
   * the grandfather pass): the merges YEAR made before launch are recorded as done (no ECON value existed to carry),
   * every completion becomes a baseline row, welcome_max_holder is the highest holder id, every live holder with a valid
   * major is owed the launch starter, and econ_launch_at is now. Once only. -> { ok, ran, at? }
   */
  function launchBody() {
    if (launched()) return { ok: true, ran: false };
    db.exec(LAUNCH_SNAPSHOT);
    const insLaunch = db.prepare('INSERT OR IGNORE INTO econ_launch_starter (holder) VALUES (?)');
    for (const r of db.prepare('SELECT id, department FROM holders WHERE merged_into IS NULL AND department IS NOT NULL').all()) {
      if (validDepartmentId(r.department)) insLaunch.run(Number(r.id));
    }
    const at = now();
    q.metaIns.run('econ_launch_at', String(at));
    return { ok: true, ran: true, at }; // The caller logs `at` without reading it back after the commit
  }

  function grandfatherBody(rows) {
    if (!Array.isArray(rows)) return fail('bad_args');
    if (q.metaGet.get('gate_on_at')) return { ok: true, ran: false, count: 0 };
    let count = 0;
    const at = now();
    const touched = new Set();
    for (const r of rows) {
      const holderId = r && r.holderId;
      if (!isPosInt(holderId) || !liveHolder(holderId) || !isStr(r.courseId) || !lookupCourse(r.courseId)) continue;
      ensureWalletRow(holderId);
      q.grandIns.run(holderId, r.courseId);
      enrolWrite(holderId, r.courseId, true, at, { refill: false });
      bump(holderId);
      touched.add(holderId);
      count++;
    }
    // One refill per holder, after all its rows.
    for (const h of touched) refillLive(h);
    q.metaIns.run('gate_on_at', String(at));
    return { ok: true, ran: true, count };
  }

  /** Close a holder's open listings (state `removed` by default); their listed item rows are left to the caller. */
  function closeListings(holderId, state, at) {
    const ids = q.listingsOpenOf.all(holderId).map((r) => Number(r.id));
    for (const id of ids) q.listingClose.run(state, at, id);
    return ids;
  }

  function holderEconTotals(holderId) {
    const items = q.itemsOf.all(holderId);
    const byKind = new Map();
    for (const r of items) byKind.set(r.kind, (byKind.get(r.kind) || 0) + Number(r.qty));
    const passes = q.passAll.all(holderId).filter((p) => Number(p.n) > 0);
    const silver = Number(q.wallet.get(holderId)?.silver || 0);
    const enrol = q.enrolAll.all(holderId);
    const pages = Number(q.wallet.get(holderId)?.bag_pages || 1);
    const marks = !!q.grantMark.get(holderId);
    return { items, byKind, passes, silver, enrol, pages, marks };
  }

  // Only money, items and markers decide which guest carries: Wolf Bucks, items, passes, a bought bag
  // page (paid value: a guest whose only asset is page II still merges) and a grant row of its own (welcome, starter or
  // course reward, paid or a carried 0/0 marker). Enrolments never decide: they move on every merge under the
  // enrolment rules (mergeEnrol), so a stale row (a completion YEAR already deleted on an offline merge) cannot spend
  // the account's one carrying merge.
  const carries = (gt) => gt.items.length > 0 || gt.passes.length > 0 || gt.silver > 0 || gt.pages > 1 || gt.marks;

  /**
   * A merge's enrolment, on every merge (carrying, dropped or empty): the account's rows first, then each
   * guest course the account could enrol in directly (enrolRule: a major or a grandfather marker, not completed by the
   * account, prerequisite done, no other course of the department, within the load), through the one writer. The
   * guest's rows go.
   */
  function mergeEnrol(guestId, accountId, t) {
    for (const e of q.enrolAll.all(guestId)) {
      const course = lookupCourse(e.course_id);
      if (!course || q.enrolGet.get(accountId, course.id)) continue;
      if (enrolRule(accountId, course, !!q.grandHas.get(accountId, course.id))) continue;
      // No refill per row (round robin): the merge step refills once at its end, so the tasks
      // draw round-robin across every department enrolled.
      enrolWrite(accountId, course.id, true, t, { refill: false });
    }
    db.prepare('DELETE FROM econ_enrol WHERE holder = ?').run(guestId);
  }

  /** Wolf Bucks paid for bag pages 2..n (PAGE_PRICES[i] buys page i + 1). */
  const pagesPrice = (n) => PAGE_PRICES.slice(1, Math.max(1, n)).reduce((a, b) => a + b, 0);

  /**
   * Every merge, carried or dropped (spec 6.1): the account keeps the guest's pacing, so a sign-in skips no bound.
   * The 20 s claim gap runs from the later last claim of the two; the guest's task claims and counter books count
   * toward the account's for EVERY Reno day the guest has rows for (zero-delta merge_in rows, note '<what> <dayKey> <n>'),
   * so a merge just after midnight and a clock set back across it reopen neither limit. A guest has at most one row per
   * kind per day it played (a guest unseen for 60 days is pruned), so this is a handful of rows.
   */
  function carryPacing(guestId, accountId, t) {
    const gw = q.wallet.get(guestId);
    let wrote = false;
    const last = gw?.last_task_at == null ? null : Number(gw.last_task_at);
    if (last != null && isTime(last)) {
      ensureWalletRow(accountId);
      wrote = Number(q.walletLastTaskMax.run(last, accountId, last).changes) === 1 || wrote;
    }
    for (const r of q.taskDaysOf.all(guestId)) {
      const n = Math.min(Number(r.n), TASK_BONUS_PER_DAY);
      if (isDay(r.day) && n > 0) { ledger(accountId, 'merge_in', { note: `tasks ${r.day} ${n}`, counterparty: guestId, at: t }); wrote = true; }
    }
    for (const r of q.counterDaysOf.all(guestId)) {
      const n = Math.min(Number(r.n), COUNTER.dailyBooks);
      if (isDay(r.day) && n > 0) { ledger(accountId, 'merge_in', { note: `counter ${r.day} ${n}`, counterparty: guestId, at: t }); wrote = true; }
    }
    return wrote;
  }

  /**
   * Bag pages on a merge (spec 6.1), carried or dropped: the account ends with max(account, guest) pages (merge_in
   * 'pages <n>' when it rises) and the guest goes back to 1 (a zero-delta '<outKind>' row 'pages <n>'). On the first,
   * carrying merge a page both had is refunded to the account (page_refund, once per guest); a dropped merge refunds
   * nothing (its Wolf Bucks are dropped too, so a refund there would pay out per throwaway guest).
   */
  function mergePages(guestId, accountId, gp, first, outKind, t) {
    if (!(gp > 1)) return null;
    const ap = Number(ensureWalletRow(accountId).bag_pages);
    q.walletPagesSet.run(1, guestId);
    ledger(guestId, outKind, { note: `pages ${gp}`, counterparty: accountId, at: t });
    const out = { pages: Math.max(ap, gp), refund: 0, refundDropped: 0 };
    if (gp > ap) {
      q.walletPagesSet.run(gp, accountId);
      ledger(accountId, 'merge_in', { note: `pages ${gp}`, counterparty: guestId, at: t });
    }
    const both = Math.min(ap, gp);
    const owed = first ? pagesPrice(both) : 0;
    const note = `guest ${guestId} pages ${both}`;
    if (owed > 0 && !q.ledgerHasKindNote.get(accountId, 'page_refund', note)) {
      const arrive = Math.min(owed, silverRoom(accountId));
      if (arrive > 0) ledger(accountId, 'page_refund', { silver: arrive, counterparty: guestId, note, at: t });
      if (owed > arrive) ledger(accountId, 'merge_cap', { counterparty: guestId, note: `page refund dropped ${owed - arrive}`, at: t });
      out.refund = arrive;
      out.refundDropped = owed - arrive;
    }
    return out;
  }

  /** A holder that existed at launch (spec 6.6): ids up to welcome_max_holder (YEAR's AUTOINCREMENT ids only grow). */
  function welcomeEligible(holderId) {
    const max = Number(q.metaGet.get('welcome_max_holder')?.v);
    return Number.isSafeInteger(max) && holderId <= max;
  }

  /**
   * The welcome marker of a merge (spec 6.1, every merge); true when it was written. Never on an account that is itself
   * owed a welcome ('s class): its own welcome stays owed and is paid at its next econ_hello,
   * so a direct sign-in and a hello-first one end the same. The marker only records a welcome on an account that has
   * none of its own to lose.
   */
  function welcomeMarker(guestId, accountId, t) {
    if (!q.ledgerHasKind.get(guestId, 'welcome') || q.ledgerHasKind.get(accountId, 'welcome')) return false;
    if (welcomeEligible(accountId)) return false;
    ensureWalletRow(accountId);
    ledger(accountId, 'welcome', { note: 'merged guest', counterparty: guestId, at: t });
    return true;
  }

  /** Spec 6.1. Runs inside YEAR's mergeGuestToAccount transaction (after the guest row is marked merged). */
  function mergeBody(guestId, accountId, at, complete = null, replay = false) {
    const g = isPosInt(guestId) ? q.holder.get(guestId) : null;
    const a = isPosInt(accountId) ? liveHolder(accountId) : null;
    if (!g || g.kind !== 'guest' || !a || a.kind !== 'account' || guestId === accountId) return fail('bad_args');
    if (g.merged_into != null && Number(g.merged_into) !== accountId) return fail('bad_args');
    if (at !== undefined && !isTime(at)) return fail('bad_args');
    const t = at === undefined ? now() : at;
    // Once per guest (econ_merged): YEAR merges a guest once, and the replay of merges made while ECON was off skips
    // guests already here. No other merge is pending while this one runs (ECON attaches only after the
    // replay, and every merge while it is attached runs in YEAR's transaction), so nothing runs before it.
    if (q.mergedGet.get(guestId)) return { ok: true, carried: false, dropped: false, already: true };
    q.mergedIns.run(guestId, accountId, t);
    mergedNow.set(accountId, guestId);
    // PROF_ERRANDS: the guest's quest parcels never migrate (carried, dropped or empty merge alike): each kind leaves
    // with one merge_drop row before the totals are read, and the errands module moves its own rows in this transaction.
    dropQuestItems(guestId, accountId, t);
    if (typeof errandHooks?.onMergeInTx === 'function') errandHooks.onMergeInTx(guestId, accountId, t);
    const gt = holderEconTotals(guestId);
    // Every merge: every request id of the guest moves to the account (results inside REQUEST_TTL_MS, older ones as tombstones),
    // so a request resent after sign-in replays or answers stale_req and is never run again on the account; the guest's
    // open tasks are not merged. The age is measured against now, not against the merge's own time `t` (a pending merge
    // replayed days later runs at its historical merged_at).
    q.reqMove.run(accountId, now() - REQUEST_TTL_MS, guestId);
    db.prepare('DELETE FROM econ_tasks WHERE holder = ?').run(guestId);
    // Grandfathering moves with every merge (carrying, dropped or empty), before any early return, like the YEAR
    // sessions it stands for (spec 6.6): a guest that dropped its grandfathered course and holds nothing still brings it.
    if (Number(q.grandMove.run(accountId, guestId).changes) > 0) bump(accountId); // a marker-only move is a change too
    db.prepare('DELETE FROM econ_grandfather WHERE holder = ?').run(guestId);
    const paced = carryPacing(guestId, accountId, t);
    // The welcome is once per player (spec 6.1, 8.1): a guest that had it closes it for the account on EVERY merge
    // (carried, dropped or empty) with a zero-delta marker; its 100 arrive (or are dropped) with its Wolf Bucks below.
    // The starter and course rewards answer the account's own declaration and completions: only the carrying guest's
    // close them (markers below); a dropped or empty guest's were forfeited with its assets (spec 6.1, 6.6).
    const marked = welcomeMarker(guestId, accountId, t);
    // Books read per course move on every merge (carried, dropped or empty), like YEAR's sessions. YEAR's completion
    // check (`complete`, inside YEAR's merge) then runs before the enrolments move: a course the books complete frees
    // the account's enrolment in it and admits the guest's next course of that department.
    const progressed = mergeProgress(guestId, accountId, t, replay);
    if (progressed) { ensureWalletRow(accountId); bump(accountId); }
    if (typeof complete === 'function') complete();
    mergeEnrol(guestId, accountId, t);
    if (!carries(gt)) {
      if (paced || marked) bump(accountId);
      petHooks?.onMergeInTx?.(guestId, accountId, { carried: false, at: t });
      if (quadfunHooks?.onMergeInTx) quadfunHook(() => quadfunHooks.onMergeInTx(guestId, accountId, t)); // QUAD_FUN
      golemMerge(guestId, accountId, { carried: false, at: t, replay });
      return { ok: true, carried: false, dropped: false };
    }
    ensureWalletRow(guestId);
    const aw = ensureWalletRow(accountId);
    const first = aw.guest_merged_at == null;
    const outKind = first ? 'merge_out' : 'merge_drop';

    // Close the guest's side to exactly 0.
    closeListings(guestId, 'removed', t);
    for (const [kind, n] of gt.byKind) ledger(guestId, outKind, { itemKind: kind, qty: -n, counterparty: accountId, at: t });
    if (gt.silver > 0) ledger(guestId, outKind, { silver: -gt.silver, counterparty: accountId, at: t });
    for (const p of gt.passes) ledger(guestId, outKind, { dept: p.dept_id, pass: -Number(p.n), counterparty: accountId, at: t });
    db.prepare('DELETE FROM econ_items WHERE holder = ?').run(guestId);
    // Pages before the items arrive, so the account's new page is there for them to land in.
    const pages = mergePages(guestId, accountId, gt.pages, first, outKind, t);
    bump(guestId);
    if (!first) {
      if (pages || paced || marked) bump(accountId);
      petHooks?.onMergeInTx?.(guestId, accountId, { carried: false, at: t });
      if (quadfunHooks?.onMergeInTx) quadfunHook(() => quadfunHooks.onMergeInTx(guestId, accountId, t)); // QUAD_FUN
      golemMerge(guestId, accountId, { carried: false, at: t, replay });
      return pages ? { ok: true, carried: false, dropped: true, pages: pages.pages } : { ok: true, carried: false, dropped: true };
    }

    q.walletMerged.run(t, accountId);
    // The carrying guest's starter and course rewards arrive through merge_in; zero-delta markers keep the account from
    // being paid again for them, even after the guest is forgotten. Dropped and empty merges write none (spec 6.6).
    if (q.ledgerHasKind.get(guestId, 'starter') && !q.ledgerHasKind.get(accountId, 'starter')) {
      ledger(accountId, 'starter', { note: 'merged guest', counterparty: guestId, at: t });
    }
    for (const r of q.rewardNotes.all(guestId)) {
      if (!q.ledgerHasKindNote.get(accountId, 'course_reward', r.note)) {
        ledger(accountId, 'course_reward', { note: r.note, counterparty: guestId, at: t });
      }
    }
    // The NevadaFIT starter (quest_reward) follows the course rewards: the guest's Wolf Bucks arrive in merge_in below and
    // a zero-delta marker closes it for the account. An account already paid keeps its one row (no second row, nothing
    // minted). Dropped and empty merges write no marker.
    // PLAY_FIRST (docs/designs/play-first.md, unswitched: a money invariant): the starter is once per player, so an
    // account that already held its own row for a note does not get its guest's Wolf Bucks from that note's row: they
    // are taken off the carried silver below (bounded by the guest's silver) and logged as one merge_cap row.
    const questDup = [];
    for (const r of q.questRewardNotes.all(guestId)) {
      if (!q.ledgerHasKindNote.get(accountId, 'quest_reward', r.note)) {
        ledger(accountId, 'quest_reward', { note: r.note, counterparty: guestId, at: t });
      } else {
        questDup.push([r.note, Math.max(0, Number(q.questRewardSilver.get(guestId, r.note)?.s || 0))]);
      }
    }
    const result = { ok: true, carried: true, dropped: false, silver: 0, silverDropped: 0, passes: {}, items: {} };
    if (pages) Object.assign(result, { pages: pages.pages, pageRefund: pages.refund, pageRefundDropped: pages.refundDropped });

    // Silver, capped at MERGE_SILVER_CAP (and MAX_SILVER).
    if (gt.silver > 0) {
      let carried = gt.silver;
      for (const [note, owed] of questDup) {
        const n = Math.min(owed, carried);
        if (!(n > 0)) continue;
        carried -= n;
        ledger(accountId, 'merge_cap', { counterparty: guestId, note: `quest_reward ${note} dropped ${n}`, at: t });
      }
      const arrive = Math.min(carried, MERGE_SILVER_CAP, silverRoom(accountId));
      if (arrive > 0) ledger(accountId, 'merge_in', { silver: arrive, counterparty: guestId, at: t });
      if (carried > arrive) {
        ledger(accountId, 'merge_cap', { counterparty: guestId, note: `dropped ${carried - arrive}`, at: t });
      }
      result.silver = arrive;
      result.silverDropped = gt.silver - arrive;
    }

    // Passes add up per department, capped at PASS_CAP; the overflow comes back as bound books.
    const extraBooks = new Map();
    for (const p of gt.passes) {
      const have = Number(q.passGet.get(accountId, p.dept_id)?.n || 0);
      const arrive = Math.max(0, Math.min(Number(p.n), PASS_CAP - have));
      if (arrive > 0) ledger(accountId, 'merge_in', { dept: p.dept_id, pass: arrive, counterparty: guestId, at: t });
      const over = Number(p.n) - arrive;
      const book = bookIdFor(p.dept_id);
      if (over > 0 && book) extraBooks.set(book, (extraBooks.get(book) || 0) + over);
      result.passes[p.dept_id] = arrive;
    }

    // Items arrive bound; chests and boxes also bind their contents. One merge_in row per kind.
    const arriving = new Map(gt.byKind);
    for (const [book, n] of extraBooks) arriving.set(book, (arriving.get(book) || 0) + n);
    const wornByKind = new Map();
    for (const r of gt.items) {
      if (r.place === 'worn') {
        if (!wornByKind.has(r.kind)) wornByKind.set(r.kind, []);
        wornByKind.get(r.kind).push(r);
      }
    }
    for (const [kind, n] of arriving) {
      const cat = itemById(kind)?.category;
      const bc = cat === 'chest' || cat === 'box' ? 1 : 0;
      const origin = ledger(accountId, 'merge_in', { itemKind: kind, qty: n, counterparty: guestId, at: t });
      let left = n;
      for (const w of wornByKind.get(kind) || []) {
        if (q.wornAt.get(accountId, w.wear_slot)) continue;
        q.itemIns.run(accountId, kind, Number(w.qty), 1, bc, 'worn', null, w.wear_slot, t, origin);
        left -= Number(w.qty);
      }
      if (left > 0) applyPlacement(accountId, kind, 1, bc, planPlacement(accountId, kind, left, 1, bc), origin, t);
      result.items[kind] = n;
    }

    // Enrolment moved before the carry decision (mergeEnrol, every merge). Each row it wrote refilled through the one
    // writer: both sides were cleaned by steps a and b first, and YEAR's completions are final by now, so no carried row
    // is stale.

    petHooks?.onMergeInTx?.(guestId, accountId, { carried: true, at: t });
    if (quadfunHooks?.onMergeInTx) quadfunHook(() => quadfunHooks.onMergeInTx(guestId, accountId, t)); // QUAD_FUN
    golemMerge(guestId, accountId, { carried: true, at: t, replay });
    bump(accountId);
    return result;
  }

  /**
   * Merges YEAR made while ECON was off, every one, in YEAR's order (merged_at, then guest id): what
   * ECON replays before it attaches. Reads only. -> [{ guestId, accountId, at }]
   */
  function pendingMerges() {
    // Before launch nothing is pending (J1): the launch snapshot records every merge YEAR made until then as done.
    if (!launched()) return [];
    return q.pendingMergesAll.all().map((r) => ({
      guestId: Number(r.id), accountId: Number(r.account), at: r.at != null && isTime(Number(r.at)) ? Number(r.at) : null,
    }));
  }

  /**
   * One ECON-off merge, replayed before ECON attaches, in the caller's transaction: the same steps as
   * a live merge (mergeStepBody: the guest's own settle, the account's own, the body, the account's own again, then one
   * task refill). YEAR deleted the guest's YEAR rows when it merged, so a replay need not equal the live merge (an
   * accepted limit, spec 6.1); it is deterministic, mints nothing beyond the holders' own launch entitlements, and
   * carries Wolf Bucks and items by the carry rule. Its enrolment hygiene, in order: the account's enrolments of courses
   * YEAR lists as completed at replay time go (step b), then the guest's rows arrive under the load cap (the body), then
   * one refill. Throws on any failure.
   */
  function replayMergeBody(guestId, accountId, at) {
    // mergeStepBody runs mergeBody, which calls the pet and the Golem merge hooks (with replay: true) on every path.
    const r = mergeStepBody(guestId, accountId, at ?? undefined, { replay: true });
    if (!r?.ok) throw new Error(`merge of guest ${guestId} refused: ${r?.code || 'internal'}`);
    // A replay runs outside any YEAR merge: a later completion in the same transaction (the attach's sweep) is not one.
    mergedNow.delete(Number(accountId));
    return r;
  }

  /**
   * Another guest YEAR merged into this account that ECON has not run: never while ECON is attached
   * (every ECON-off merge is replayed first), so a live merge that finds one is refused (fail closed). Reads only.
   * -> that guest's id, or null
   */
  function otherPendingInto(accountId, guestId) {
    const r = isPosInt(accountId) ? q.pendingOther.get(accountId, isPosInt(guestId) ? guestId : 0) : null;
    return r ? Number(r.id) : null;
  }

  /** True once ECON has run this guest's merge (econ_merged). Reads only. */
  function mergedGuest(guestId) {
    return isPosInt(guestId) && !!q.mergedGet.get(guestId);
  }

  /**
   * Events after launch that got no grant (ECON pays only for what it sees), for `econ report`: completions
   * of live holders not in the launch baseline with no course_reward row of their own, and live holders with a major
   * and no starter row (`launch: true` ones are the snapshot's, paid by their next settle). Reads only.
   */
  function ungranted() {
    return {
      courses: q.ungrantedCourses.all().map((r) => ({ holder: Number(r.holder), courseId: r.course_id, at: Number(r.at) })),
      starters: q.ungrantedStarters.all().filter((r) => validDepartmentId(r.department))
        .map((r) => ({ holder: Number(r.holder), department: r.department, launch: !!r.launch })),
      held: { windows: heldWindows() },
    };
  }

  const parseMeta = (v) => { try { return JSON.parse(v); } catch { return null; } };
  /**
   * The held windows, for the report: each { from, to, reason } (to null: still held). index.js writes
   * them to econ_meta (best effort, only after launch). The report lists the windows only, never the sessions in them:
   * YEAR rewrites session rows when it merges, so which sessions a window held cannot be told reliably; what was
   * unpaid in a window is the operator's to judge (spec 10).
   */
  function heldWindows() {
    let windows = parseMeta(q.metaGet.get('econ_held_windows')?.v || '[]');
    if (!Array.isArray(windows)) windows = [];
    const out = windows.filter((w) => w && typeof w === 'object' && Number.isSafeInteger(Number(w.from)) && Number.isSafeInteger(Number(w.to)))
      .map((w) => ({ from: Number(w.from), to: Number(w.to), reason: typeof w.reason === 'string' ? w.reason : null }));
    const open = parseMeta(q.metaGet.get('econ_held_since')?.v || 'null');
    if (open && Number.isSafeInteger(Number(open.at))) out.push({ from: Number(open.at), to: null, reason: typeof open.reason === 'string' ? open.reason : null });
    return out;
  }

  /** What a holder still owes itself before ECON may act for it (spec 10, the lock); null when nothing. Reads only. */
  function debtOf(holderId) {
    const h = isPosInt(holderId) ? liveHolder(holderId) : null;
    if (!h) return null;
    // Rounds 19-21: the holder's launch entitlements (the snapshot's starter and the welcome) and enrolment hygiene (a
    // completed course still enrolled; no money). Nothing is derived from an ECON-off period (no course reward, no
    // starter for a declaration ECON did not see; `econ report` lists those), and no merge is ever owed here: ECON-off
    // merges are replayed before ECON attaches.
    const starter = !!q.launchStarterHas.get(holderId) && !q.ledgerHasKind.get(holderId, 'starter');
    const welcome = welcomeEligible(holderId) && !q.ledgerHasKind.get(holderId, 'welcome');
    const enrolled = q.enrolDone.all(holderId).map((r) => r.course_id);
    return starter || welcome || enrolled.length ? { starter, welcome, enrolled } : null;
  }

  /**
   * Clears a holder's debt in the caller's transaction, all or nothing (spec 10): the holder's own settle
   * (every stale enrolment goes first, then the launch snapshot's starter and the welcome), then one task refill, last,
   * on every settle (G3: never between two removals). Any failure throws (the caller rolls
   * back, the holder stays locked). -> { ok, starter, welcome, unenrolled }
   */
  function settleBody(holderId) {
    if (!isPosInt(holderId) || !liveHolder(holderId)) return fail('retired');
    const own = ownSettleBody(holderId);
    refillLive(holderId);
    return { ok: true, ...own };
  }

  /**
   * A holder's own settle, in the caller's transaction (spec 10): the unenrolment of completed courses,
   * then the launch snapshot's starter. No merge runs here, no task is refilled, and nothing is derived from an ECON-off
   * period. Throws on any failure.
   */
  function ownSettleBody(holderId) {
    // A completed course still enrolled (the live completion path unenrols in courseRewardBody; a completion ECON did not
    // see, or one an offline merge brought, did not): unenrolled first, whatever the reward markers say.
    // Every stale row goes before anything refills: the caller refills once at its end.
    let unenrolled = 0;
    for (const r of q.enrolDone.all(holderId)) {
      if (enrolWrite(holderId, r.course_id, false, now(), { refill: false })) unenrolled++;
    }
    // The launch snapshot's starter: a holder declared when ECON launched, once. No other starter is derived.
    let starter = false;
    if (q.launchStarterHas.get(holderId) && !q.ledgerHasKind.get(holderId, 'starter')) {
      const g = starterBody(holderId);
      if (!g?.ok) throw new Error(`starter refused: ${g?.code || 'internal'}`);
      starter = !!g.granted;
    }
    // The launch welcome: a holder that existed at launch, once, here and not only at an econ_hello, so
    // a guest's and an account's welcome are both written before a merge body moves (or caps) any Wolf Bucks: hello-first,
    // guest-hello-first and a direct sign-in write the same rows in the same order, also at the wallet ceiling.
    let welcome = false;
    if (welcomeEligible(holderId) && !q.ledgerHasKind.get(holderId, 'welcome')) {
      const w = welcomeBody(holderId);
      if (!w?.ok) throw new Error(`welcome refused: ${w?.code || 'internal'}`);
      welcome = !!w.granted;
    }
    return { starter, welcome, unenrolled };
  }

  /**
   * Step a of every merge: the guest's own debts, written on the guest before anything of it
   * is read or moved. For a guest YEAR has marked merged into the account and ECON has not merged yet, liveHolder admits
   * it for this settle only (actingGuest). A guest ECON already merged, or one that is gone, has nothing to settle.
   * Throws on any failure (the merge fails closed).
   */
  function settleGuestOwnBody(guestId) {
    const g = isPosInt(guestId) ? q.holder.get(guestId) : null;
    if (!g || g.kind !== 'guest' || q.mergedGet.get(guestId)) return null;
    if (g.merged_into == null) return ownSettleBody(guestId);
    const prev = actingGuest;
    actingGuest = guestId;
    try { return ownSettleBody(guestId); } finally { actingGuest = prev; }
  }

  /**
   * One merge, both sides settled first: (a) the guest's own settle, (b) the account's own,
   * (c) the merge body, (d) the account's own again, then one task refill, last. Every merge goes through
   * here: the live one (YEAR's merge hook) and an ECON-off one replayed before ECON attaches.
   */
  function mergeStepBody(guestId, accountId, at, { replay = false, complete = null } = {}) {
    const g = isPosInt(guestId) ? q.holder.get(guestId) : null;
    const a = isPosInt(accountId) ? liveHolder(accountId) : null;
    const valid = g && g.kind === 'guest' && a && a.kind === 'account' && guestId !== accountId
      && (g.merged_into == null || Number(g.merged_into) === accountId) && (at === undefined || isTime(at));
    if (!valid || q.mergedGet.get(guestId)) return mergeBody(guestId, accountId, at);
    settleGuestOwnBody(guestId);
    ownSettleBody(accountId);
    const r = mergeBody(guestId, accountId, at, complete, replay);
    if (!r?.ok) return r;
    carryBaseline(guestId, accountId, at === undefined ? now() : at, replay);
    ownSettleBody(accountId);
    refillLive(accountId);
    return r;
  }

  /**
   * A guest's pre-launch completion (econ_course_baseline) that the merge brought the account becomes the account's
   * baseline row, so `econ report` never lists it as unpaid; an own completion of the account's of the same course,
   * made before the merge, is not one the merge brought and stays listed when unpaid. Live, the
   * completions YEAR wrote inside this merge are known exactly (courseRewardBody, in this transaction); a replay of an
   * ECON-off merge reads YEAR's completion time, which YEAR's merge writes as the merge's own time (merged_at): an own
   * completion made in the same millisecond as an ECON-off merge is the documented limit (spec 10).
   */
  function carryBaseline(guestId, accountId, t, replay) {
    const brought = mergeBrought.get(accountId) || new Set();
    mergeBrought.delete(accountId);
    for (const b of q.baselineOf.all(guestId)) {
      const c = q.completionAt.get(accountId, b.course_id);
      if (!c) continue;
      if (replay ? Number(c.at) === t : brought.has(b.course_id)) q.baselineIns.run(accountId, b.course_id);
    }
  }

  /** A holder's identity for the per-frame sign-in check: { kind, pid, retired } or null when it does not exist. */
  function holderIdentity(holderId) {
    const row = isPosInt(holderId) ? q.holder.get(holderId) : null;
    if (!row) return null;
    return { kind: row.kind, pid: row.pid ?? null, retired: row.merged_into != null };
  }

  /** Spec 8.2. Runs inside YEAR's forget / prune transaction. */
  function forgetBody(holderId) {
    if (!isPosInt(holderId)) return fail('bad_args');
    const at = now();
    q.metaSet.run('forget_open', '1');
    const listings = closeListings(holderId, 'removed', at);
    db.prepare("UPDATE econ_listings SET seller_name = '' WHERE seller = ?").run(holderId);
    db.prepare('DELETE FROM econ_items WHERE holder = ?').run(holderId);
    db.prepare('DELETE FROM econ_passes WHERE holder = ?').run(holderId);
    db.prepare('DELETE FROM econ_enrol WHERE holder = ?').run(holderId);
    db.prepare('DELETE FROM econ_tasks WHERE holder = ?').run(holderId);
    db.prepare('DELETE FROM econ_wallet WHERE holder = ?').run(holderId);
    db.prepare('DELETE FROM econ_requests WHERE holder = ?').run(holderId);
    db.prepare('DELETE FROM econ_ip WHERE holder = ?').run(holderId);
    db.prepare('DELETE FROM econ_course_baseline WHERE holder = ?').run(holderId);
    db.prepare('DELETE FROM econ_launch_starter WHERE holder = ?').run(holderId);
    db.prepare('DELETE FROM econ_grandfather WHERE holder = ?').run(holderId);
    db.prepare('DELETE FROM econ_merged WHERE guest = ? OR account = ?').run(holderId, holderId);
    db.prepare('DELETE FROM econ_progress WHERE holder = ?').run(holderId);
    db.prepare('DELETE FROM econ_guide WHERE holder = ?').run(holderId);
    const ledgerRows = Number(db.prepare('DELETE FROM econ_ledger WHERE holder = ?').run(holderId).changes);
    petHooks?.onForgetInTx?.(holderId);
    try { errandHooks?.onForgetInTx?.(holderId); } catch {}
    if (quadfunHooks?.onForgetInTx) quadfunHook(() => quadfunHooks.onForgetInTx(holderId)); // QUAD_FUN
    try { golemHooks?.onForgetInTx?.(holderId); } catch { /* the golem hook keeps its own savepoint */ }
    q.metaSet.run('forget_open', '0');
    return { ok: true, listingsRemoved: listings.length, ledgerRows };
  }

  // ==== market (spec 7, 8.1, 8.2, 12) ===========================================================================
  // Listings, purchases, cancels, expiry and removals. Same rules as above: *Body functions run inside guarded(),
  // refusals come before any write (or are rolled back with the SAVEPOINT), every conditional update is checked for
  // exactly one changed row. Ledger rows exactly as 8.1: list (0/0, note = Reno day key, for the 20-per-day rule),
  // list_fee, buy (buyer), sale and sale_tax (seller); cancel / expire / remove are place changes only (an admin row
  // 0/0 with the reason marks a removal). Items that come back use system placement (Pending when the bag is full).

  // Trade lookups (the median and the shared-IP report) read buy rows by kind: index econ_ledger_buy (the schema).

  P('mktListing', 'SELECT * FROM econ_listings WHERE id = ?');
  P('mktListingIns', `INSERT INTO econ_listings (seller, seller_name, kind, qty_start, qty_left, unit_price, fee, created,
    expires, state) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open')`);
  P('mktOpenCount', "SELECT COUNT(*) AS n FROM econ_listings WHERE seller = ? AND state = 'open'");
  P('mktListedToday', "SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'list' AND note = ?");
  P('mktItemToListed', "UPDATE econ_items SET place = 'listed', slot = NULL, wear_slot = NULL, listing = ? WHERE id = ? AND place = 'bag'");
  P('mktItemInsListed', `INSERT INTO econ_items (holder, kind, qty, bound, bind_contents, place, slot, wear_slot, listing, created, origin)
    VALUES (?, ?, ?, ?, ?, 'listed', NULL, NULL, ?, ?, ?)`);
  P('mktListedRow', "SELECT * FROM econ_items WHERE listing = ? AND place = 'listed'");
  P('mktTake', `UPDATE econ_listings SET qty_left = qty_left - ?,
    state = CASE WHEN qty_left - ? = 0 THEN 'sold' ELSE state END,
    closed_at = CASE WHEN qty_left - ? = 0 THEN ? ELSE closed_at END
    WHERE id = ? AND state = 'open' AND qty_left >= ?`);
  P('mktDue', "SELECT id FROM econ_listings WHERE state = 'open' AND expires <= ? ORDER BY expires, id");
  P('mktOpenSellers', `SELECT DISTINCT l.seller AS holder, h.pid AS pid, h.kind AS kind FROM econ_listings l
    LEFT JOIN holders h ON h.id = l.seller WHERE l.state = 'open' ORDER BY l.seller`);
  P('mktMineOpen', "SELECT * FROM econ_listings WHERE seller = ? AND state = 'open' ORDER BY created, id");
  P('mktMineRecent', `SELECT * FROM econ_listings WHERE seller = ? AND state != 'open'
    ORDER BY closed_at DESC, id DESC LIMIT 20`);
  P('mktHistCount', "SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind IN ('buy', 'sale')");
  P('mktHist', `SELECT g.id, g.at, g.kind, g.item_kind, g.qty_delta, g.silver_delta, l.unit_price, t.silver_delta AS tax
    FROM econ_ledger g
    LEFT JOIN econ_listings l ON l.id = g.listing
    LEFT JOIN econ_ledger t ON t.id = g.id + 1 AND t.kind = 'sale_tax' AND t.holder = g.holder AND t.listing = g.listing
    WHERE g.holder = ? AND g.kind IN ('buy', 'sale') ORDER BY g.id DESC LIMIT ? OFFSET ?`);
  P('mktMedian', `SELECT l.unit_price AS u FROM econ_ledger g JOIN econ_listings l ON l.id = g.listing
    WHERE g.kind = 'buy' AND g.item_kind = ? ORDER BY g.id DESC LIMIT ?`);
  P('mktUnseen', `SELECT g.id, g.at, g.item_kind, g.qty_delta, g.silver_delta, g.listing, t.silver_delta AS tax
    FROM econ_wallet w
    JOIN econ_ledger g ON g.holder = w.holder AND g.kind = 'sale' AND g.id > w.seen_ledger_id
    LEFT JOIN econ_ledger t ON t.id = g.id + 1 AND t.kind = 'sale_tax' AND t.holder = g.holder AND t.listing = g.listing
    WHERE w.holder = ? ORDER BY g.id ASC LIMIT ?`);
  P('mktSeenUpTo', 'UPDATE econ_wallet SET seen_ledger_id = ? WHERE holder = ? AND seen_ledger_id < ?');
  // Live delivery of one sale moves the mark only when no older sale is still unseen (those come with the next state).
  P('mktSeenExact', `UPDATE econ_wallet SET seen_ledger_id = ? WHERE holder = ? AND seen_ledger_id < ? AND NOT EXISTS (
    SELECT 1 FROM econ_ledger g WHERE g.holder = econ_wallet.holder AND g.kind = 'sale'
      AND g.id > econ_wallet.seen_ledger_id AND g.id < ?)`);
  // econ_ip keeps only (holder, Reno day, hash), no times, so "within 24 h" is approximated by both holders having
  // logged the hash on today or yesterday, not necessarily the same day: 23:55 and 00:05 across Reno midnight match.
  // It over-approximates (up to ~48 h apart); the flag only feeds the admin report, it never blocks a trade.
  P('mktIpShared', `SELECT 1 AS ok FROM econ_ip a JOIN econ_ip b ON a.ip_hash = b.ip_hash
    WHERE a.holder = ? AND b.holder = ? AND a.day_key IN (?, ?) AND b.day_key IN (?, ?) LIMIT 1`);

  const MARKET_RETURN_STATES = new Set(['cancelled', 'expired', 'removed']);

  /** One ledger row with no wallet change (the caller applies the Silver once for several rows). req_id as ledger(). */
  function ledgerRowOnly(holderId, kind, { itemKind = null, qty = 0, silver = 0, listing = null, counterparty = null, note = null, at }) {
    if (!LEDGER_KIND_SET.has(kind)) throw new Error(`econ: unknown ledger kind ${kind}`);
    const reqId = reqCtx && reqCtx.holder === holderId ? reqCtx.req : null;
    return Number(q.ledgerIns.run(holderId, at, kind, itemKind, qty, silver, null, 0, null, listing, counterparty, reqId,
      note == null ? null : String(note)).lastInsertRowid);
  }
  const cleanName = (s) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 32) : '');

  /** Open listings, new listings today and what is left of both (econ_state caps.listingsLeft). */
  function marketCaps(holderId, dayKey) {
    const open = Number(q.mktOpenCount.get(holderId).n);
    const today = Number(q.mktListedToday.get(holderId, dayKey).n);
    const left = Math.max(0, Math.min(MARKET.maxNewPerDay - today, MARKET.maxOpen - open));
    return { open, today, left };
  }

  function listBody(holderId, itemId, qty, unit, opts) {
    const { sellerName, at = now() } = asOpts(opts);
    const refused = holderRefusal(holderId);
    if (refused) return refused;
    const name = cleanName(sellerName);
    // Every field's shape is checked before the item is read, so a malformed field never reveals what is owned.
    if (!name || !isTime(at) || !isPosInt(itemId) || !isPosInt(qty) || !isPosInt(unit)) return fail('bad_args');
    const row = ownedItem(holderId, itemId);
    if (!row) return fail('no_item');
    if (row.place === 'worn') return fail('worn');
    if (row.place !== 'bag') return fail('no_item');
    const item = itemById(row.kind);
    if (!item || item.tradeable !== true || item.category === 'chest' || item.category === 'box') return fail('not_tradeable');
    if (Number(row.bound) === 1) return fail('bound');
    if (qty > Number(row.qty) || qty > item.stack) return fail('bad_args');
    if (!validPrice(row.kind, unit)) return fail('price_band', { min: item.band.min, max: item.band.max });
    const dayKey = renoDayKey(at);
    const caps = marketCaps(holderId, dayKey);
    if (caps.open >= MARKET.maxOpen) return fail('listing_cap', { reason: 'open' });
    if (caps.today >= MARKET.maxNewPerDay) return fail('listing_cap', { reason: 'daily' });
    const fee = listingFee(qty, unit);
    const w = ensureWalletRow(holderId);
    if (Number(w.silver) < fee) return fail('not_enough_silver');
    const expires = at + MARKET.expiryMs;
    const listingId = Number(q.mktListingIns.run(holderId, name, row.kind, qty, qty, unit, fee, at, expires).lastInsertRowid);
    ledger(holderId, 'list', { itemKind: row.kind, itemId: Number(row.id), listing: listingId, note: dayKey, at });
    ledger(holderId, 'list_fee', { silver: -fee, listing: listingId, at }); // conditional on silver >= fee
    if (qty === Number(row.qty)) {
      if (Number(q.mktItemToListed.run(listingId, row.id).changes) !== 1) throw new Error('econ: list race');
    } else {
      takeFrom(row, qty);
      q.mktItemInsListed.run(holderId, row.kind, qty, row.bound, row.bind_contents, listingId, at, row.origin);
    }
    bump(holderId);
    return { ok: true, listingId, fee, kind: row.kind, qty, unit, expires };
  }

  /** Close an open listing as state and return its listed row to the seller (system placement). */
  function returnListing(listing, state, at) {
    if (!MARKET_RETURN_STATES.has(state)) throw new Error(`econ: bad close state ${state}`);
    if (Number(q.listingClose.run(state, at, listing.id).changes) !== 1) return false;
    const seller = Number(listing.seller);
    const row = q.mktListedRow.get(listing.id);
    if (row) {
      q.itemDel.run(row.id);
      const b = Number(row.bound);
      const bc = Number(row.bind_contents);
      ensureWalletRow(seller);
      applyPlacement(seller, row.kind, b, bc, planPlacement(seller, row.kind, Number(row.qty), b, bc), Number(row.origin), at);
    }
    bump(seller);
    return { qty: row ? Number(row.qty) : 0 };
  }

  function buyBody(buyerId, listingId, qty, expectUnit, opts) {
    const { ipShared = false, at = now() } = asOpts(opts);
    const refused = holderRefusal(buyerId);
    if (refused) return refused;
    // Malformed fields are bad_args before the listing is read (a malformed expectUnit must not reveal the unit).
    if (!isPosInt(listingId) || !isPosInt(qty) || !isPosInt(expectUnit) || !isTime(at)) return fail('bad_args');
    const l = q.mktListing.get(listingId);
    if (!l || l.state !== 'open' || Number(l.expires) <= at) return fail('listing_gone');
    const seller = Number(l.seller);
    if (seller === buyerId) return fail('self_buy');
    if (!liveHolder(seller)) return fail('listing_gone');
    const unit = Number(l.unit_price);
    if (expectUnit !== unit) return fail('price_changed', { unit });
    if (qty > Number(l.qty_left)) return fail('listing_gone', { qtyLeft: Number(l.qty_left) });
    const row = q.mktListedRow.get(l.id);
    if (!row || Number(row.qty) !== Number(l.qty_left)) throw new Error('econ: listed row out of step');
    const total = qty * unit;
    const tax = salesTax(qty, unit);
    const bw = ensureWalletRow(buyerId);
    if (Number(bw.silver) < total) return fail('not_enough_silver');
    const sw = ensureWalletRow(seller);
    const net = total - tax; // >= 0: tax <= total for every unit inside the bands
    if (Number(sw.silver) + net > MAX_SILVER) return fail('silver_cap'); // the seller ends with +net, not +gross
    if (Number(q.mktTake.run(qty, qty, qty, at, l.id, qty).changes) !== 1) return fail('listing_gone');
    takeFrom(row, qty);
    const note = ipShared ? 'ip_shared' : null;
    const kind = l.kind;
    const buyId = ledger(buyerId, 'buy', { itemKind: kind, qty, silver: -total, listing: l.id, counterparty: seller, note, at });
    // The seller's sale (+gross) and sale_tax (-tax) rows land together as one net wallet change, so a seller near
    // MAX_SILVER can take a sale whose net fits (the per-row wallet update would check +gross alone).
    const saleId = ledgerRowOnly(seller, 'sale', { itemKind: kind, qty: -qty, silver: total, listing: l.id, counterparty: buyerId, at });
    ledgerRowOnly(seller, 'sale_tax', { silver: -tax, listing: l.id, counterparty: buyerId, at });
    if (Number(q.walletSilver.run(net, seller, net, net).changes) !== 1) throw new Error('econ: seller silver out of range');
    applyPlacement(buyerId, kind, 0, 0, planPlacement(buyerId, kind, qty, 0, 0), buyId, at);
    bump(buyerId);
    bump(seller);
    const qtyLeft = Number(l.qty_left) - qty;
    return {
      ok: true, bought: { kind, qty, total }, listingId: l.id, seller, saleLedgerId: saleId, gross: total, tax,
      qtyLeft, sold: qtyLeft === 0,
    };
  }

  function cancelBody(holderId, listingId, opts) {
    const { at = now() } = asOpts(opts);
    const refused = holderRefusal(holderId);
    if (refused) return refused;
    if (!isPosInt(listingId) || !isTime(at)) return fail('bad_args');
    const l = q.mktListing.get(listingId);
    if (!l || Number(l.seller) !== holderId || l.state !== 'open') return fail('listing_gone');
    const r = returnListing(l, 'cancelled', at);
    if (!r) return fail('listing_gone');
    return { ok: true, listingId: Number(l.id), kind: l.kind, qty: r.qty };
  }

  /** Expire every open listing due at `at`; -> [{ listingId, seller }]. */
  function expireDueBody(at) {
    if (!isTime(at)) return fail('bad_args');
    const out = [];
    for (const { id } of q.mktDue.all(at)) {
      const l = q.mktListing.get(id);
      if (l && returnListing(l, 'expired', at)) out.push({ listingId: Number(id), seller: Number(l.seller) });
    }
    return { ok: true, expired: out };
  }

  /** Close every open listing of a seller as `removed` (ban, admin); items come back; one admin row 0/0 per listing. */
  function removeSellerListingsBody(holderId, reason, opts) {
    const { at = now() } = asOpts(opts);
    if (!isPosInt(holderId) || !isTime(at)) return fail('bad_args');
    const why = cleanName(String(reason ?? '')) || 'admin';
    const ids = [];
    for (const { id } of q.listingsOpenOf.all(holderId)) {
      const l = q.mktListing.get(id);
      if (!l || !returnListing(l, 'removed', at)) continue;
      ledger(holderId, 'admin', { itemKind: l.kind, listing: Number(id), note: `market_removed: ${why}`, at });
      ids.push(Number(id));
    }
    return { ok: true, removed: ids };
  }

  // ---- market readers ----

  const KIND_RE = /^[a-z0-9.-]{1,64}$/;

  /** WHERE clause over open, unexpired listings for a filter { cat, kind, dept } and seller ids to leave out. */
  function marketWhere({ cat = null, kind = null, dept = null, kinds = null } = {}, at, exclude = []) {
    const where = ["l.state = 'open'", 'l.expires > ?'];
    const args = [at];
    if (cat === 'book') where.push("l.kind LIKE 'book.%'");
    else if (cat === 'wear') where.push("l.kind LIKE 'wear.%'");
    else if (cat === 'pet') where.push("l.kind LIKE 'pet.%'");
    if (kind != null) { where.push('l.kind = ?'); args.push(kind); }
    if (dept != null) { where.push('l.kind = ?'); args.push(`book.${dept}`); }
    if (kinds != null) { where.push('l.kind IN (SELECT value FROM json_each(?))'); args.push(JSON.stringify(kinds)); }
    if (exclude.length) { where.push('l.seller NOT IN (SELECT value FROM json_each(?))'); args.push(JSON.stringify(exclude)); }
    return { sql: where.join(' AND '), args };
  }

  function validFilter(f) {
    if (!f || typeof f !== 'object') return false;
    if (f.cat != null && f.cat !== 'book' && f.cat !== 'wear' && f.cat !== 'pet') return false;
    if (f.kind != null && (typeof f.kind !== 'string' || !KIND_RE.test(f.kind) || itemById(f.kind)?.tradeable !== true)) return false;
    if (f.dept != null && (typeof f.dept !== 'string' || !bookIdFor(f.dept))) return false;
    if (!validMarketKinds(f.kinds)) return false;
    return true;
  }

  /** Distinct sellers with open, unexpired listings matching the filter: [{ holder, pid, kind }]; null on bad args. */
  function marketSellers(filter, at = now()) {
    if (filter === undefined || filter === null) filter = {};
    if (!validFilter(filter) || !isTime(at)) return null;
    const w = marketWhere(filter, at);
    return db.prepare(`SELECT DISTINCT l.seller AS holder, h.pid AS pid, h.kind AS kind FROM econ_listings l
      LEFT JOIN holders h ON h.id = l.seller WHERE ${w.sql}`).all(...w.args)
      .map((r) => ({ holder: Number(r.holder), pid: r.pid ?? null, kind: r.kind ?? null }));
  }

  /** Median unit price of the last MARKET.medianWindow purchases of a kind (lower middle for an even count), or null. */
  function median(kind) {
    if (!itemById(kind)) return null;
    const us = q.mktMedian.all(kind, MARKET.medianWindow).map((r) => Number(r.u)).sort((a, b) => a - b);
    if (!us.length) return null;
    const m = us.length >> 1;
    return us.length % 2 ? us[m] : Math.floor((us[m - 1] + us[m]) / 2);
  }

  /**
   * One page of open listings: sorted by unit price, then oldest; MARKET.pageSize per page; `total` is the number of
   * matching rows (not pages). `exclude` = seller holder
   * ids to leave out (blocked either way, banned). -> { ok, page, total, median{kind:unit}, rows } (no holder ids, no pids).
   */
  function marketPage(opts) {
    const { cat = null, kind = null, dept = null, kinds: wanted = null, page = 0, exclude = [], viewer = null, at = now() } = asOpts(opts);
    if (!validFilter({ cat, kind, dept, kinds: wanted }) || !Number.isInteger(page) || page < 0 || page > 10000 || !isTime(at)) {
      return fail('bad_args');
    }
    const ex = (Array.isArray(exclude) ? exclude : []).filter((n) => Number.isInteger(n));
    const w = marketWhere({ cat, kind, dept, kinds: wanted }, at, ex);
    const total = Number(db.prepare(`SELECT COUNT(*) AS n FROM econ_listings l WHERE ${w.sql}`).get(...w.args).n);
    const rows = db.prepare(`SELECT l.* FROM econ_listings l WHERE ${w.sql}
      ORDER BY l.unit_price ASC, l.created ASC, l.id ASC LIMIT ? OFFSET ?`).all(...w.args, MARKET.pageSize, page * MARKET.pageSize);
    const med = {};
    const kinds = new Set(rows.map((r) => r.kind));
    if (kind != null) kinds.add(kind);
    if (dept != null) kinds.add(`book.${dept}`);
    for (const k of wanted || []) kinds.add(k);
    for (const k of kinds) {
      const m = median(k);
      if (m != null) med[k] = m;
    }
    return {
      ok: true,
      page,
      total,
      median: med,
      rows: rows.map((r) => ({
        id: Number(r.id), kind: r.kind, qty: Number(r.qty_left), unit: Number(r.unit_price), sellerName: r.seller_name,
        expires: Number(r.expires), own: viewer != null && Number(r.seller) === viewer,
      })),
    };
  }

  /** The seller's open listings and last 20 closed ones. */
  function mine(holderId) {
    return {
      open: q.mktMineOpen.all(holderId).map((r) => ({
        id: Number(r.id), kind: r.kind, qtyLeft: Number(r.qty_left), qty: Number(r.qty_start), unit: Number(r.unit_price),
        created: Number(r.created), expires: Number(r.expires),
      })),
      recent: q.mktMineRecent.all(holderId).map((r) => ({
        id: Number(r.id), kind: r.kind, qty: Number(r.qty_start), unit: Number(r.unit_price), state: r.state,
        closedAt: r.closed_at == null ? null : Number(r.closed_at),
      })),
    };
  }

  /** Own purchases and sales from the ledger, newest first, MARKET.pageSize per page; `total` counts rows, not pages. */
  function history(holderId, page = 0) {
    if (!Number.isInteger(page) || page < 0 || page > 100000) return fail('bad_args');
    const total = Number(q.mktHistCount.get(holderId).n);
    const rows = q.mktHist.all(holderId, MARKET.pageSize, page * MARKET.pageSize).map((r) => ({
      at: Number(r.at),
      kind: r.item_kind,
      qty: Math.abs(Number(r.qty_delta)),
      unit: r.unit_price == null ? Math.abs(Number(r.silver_delta)) / Math.max(1, Math.abs(Number(r.qty_delta))) : Number(r.unit_price),
      side: r.kind === 'buy' ? 'buy' : 'sale',
      tax: r.kind === 'sale' && r.tax != null ? -Number(r.tax) : 0,
    }));
    return { ok: true, page, total, rows };
  }

  /**
   * Sales the seller has not been told about, OLDEST first, at most `limit`, and the highest ledger id among those
   * returned (seen_ledger_id moves only that far, so the next state carries the rest: each sale is sent once).
   * `more` is true only when at least one more unseen sale is waiting (one extra row is read to know), so an exact
   * multiple of `limit` never leads to an empty follow-up state.
   */
  function soldUnseen(holderId, limit = 100) {
    if (!isPosInt(holderId) || !isPosInt(limit)) return { maxId: 0, more: false, rows: [] };
    const all = q.mktUnseen.all(holderId, limit + 1);
    const more = all.length > limit;
    const rows = more ? all.slice(0, limit) : all;
    return {
      maxId: rows.length ? Number(rows[rows.length - 1].id) : 0,
      more,
      rows: rows.map((r) => ({
        listingId: Number(r.listing), kind: r.item_kind, qty: -Number(r.qty_delta), gross: Number(r.silver_delta),
        tax: r.tax == null ? 0 : -Number(r.tax), at: Number(r.at),
      })),
    };
  }

  /** Move seen_ledger_id: exact = only when no older sale is still unseen (one live sale), else up to `id`. */
  function markSeen(holderId, id, opts) {
    const { exact = false } = asOpts(opts);
    if (!Number.isInteger(holderId) || !isPosInt(id)) return false;
    const r = exact ? q.mktSeenExact.run(id, holderId, id, id) : q.mktSeenUpTo.run(id, holderId, id);
    return Number(r.changes) === 1;
  }

  /** Buyer and seller each logged the same IP hash on one of the given Reno days (spec 7.2: allowed, flagged). */
  function ipShared(a, b, dayKeys) {
    if (!Number.isInteger(a) || !Number.isInteger(b) || !Array.isArray(dayKeys) || !dayKeys.length) return false;
    const d0 = dayKeys[0];
    const d1 = dayKeys[1] ?? dayKeys[0];
    return !!q.mktIpShared.get(a, b, d0, d1, d0, d1);
  }

  function listingById(id) {
    if (!isPosInt(id)) return null;
    const r = q.mktListing.get(id);
    return r ? {
      id: Number(r.id), seller: Number(r.seller), sellerName: r.seller_name, kind: r.kind, qtyStart: Number(r.qty_start),
      qtyLeft: Number(r.qty_left), unit: Number(r.unit_price), fee: Number(r.fee), created: Number(r.created),
      expires: Number(r.expires), state: r.state, closedAt: r.closed_at == null ? null : Number(r.closed_at),
    } : null;
  }

  function openSellers() {
    return q.mktOpenSellers.all().map((r) => ({ holder: Number(r.holder), pid: r.pid ?? null, kind: r.kind ?? null }));
  }

  /**
   * Fifth 8.1 invariant, per listing: SUM(buy) + SUM(sale) + SUM(sale_tax) = -tax, where tax is the sum of
   * salesTax(n, unit) over its purchases; also buy and sale quantities equal qty_start - qty_left, and one sale and one
   * sale_tax row per buy row. A forgotten holder's ledger rows are gone (8.2), so a listing whose seller, or any of whose
   * buyers, has been forgotten (no wallet row) is skipped.
   */
  function tradeProblems() {
    const pct = MARKET.taxPercent;
    const out = [];
    for (const r of db.prepare(`
      WITH t AS (
        SELECT g.listing AS id,
          SUM(CASE WHEN g.kind = 'buy' THEN g.silver_delta ELSE 0 END) AS buy_s,
          SUM(CASE WHEN g.kind = 'sale' THEN g.silver_delta ELSE 0 END) AS sale_s,
          SUM(CASE WHEN g.kind = 'sale_tax' THEN g.silver_delta ELSE 0 END) AS tax_s,
          SUM(CASE WHEN g.kind = 'buy' THEN g.qty_delta ELSE 0 END) AS buy_q,
          SUM(CASE WHEN g.kind = 'sale' THEN -g.qty_delta ELSE 0 END) AS sale_q,
          SUM(CASE WHEN g.kind = 'buy' THEN 1 ELSE 0 END) AS buys,
          SUM(CASE WHEN g.kind = 'sale' THEN 1 ELSE 0 END) AS sales,
          SUM(CASE WHEN g.kind = 'sale_tax' THEN 1 ELSE 0 END) AS taxes,
          SUM(CASE WHEN g.kind = 'buy' THEN g.counterparty = l.seller ELSE 0 END) AS cp_ok,
          SUM(CASE WHEN g.kind = 'buy' THEN MAX(1, (g.qty_delta * l.unit_price * ${pct} + 99) / 100) ELSE 0 END) AS want_tax,
          SUM(CASE WHEN g.kind = 'buy' THEN g.qty_delta * l.unit_price ELSE 0 END) AS gross
        FROM econ_ledger g JOIN econ_listings l ON l.id = g.listing
        WHERE g.kind IN ('buy', 'sale', 'sale_tax') GROUP BY g.listing
      )
      SELECT l.id, l.qty_start, l.qty_left, l.state, COALESCE(t.buy_s, 0) AS buy_s, COALESCE(t.sale_s, 0) AS sale_s,
        COALESCE(t.tax_s, 0) AS tax_s, COALESCE(t.buy_q, 0) AS buy_q, COALESCE(t.sale_q, 0) AS sale_q,
        COALESCE(t.buys, 0) AS buys, COALESCE(t.sales, 0) AS sales, COALESCE(t.taxes, 0) AS taxes,
        COALESCE(t.cp_ok, 0) AS cp_ok, COALESCE(t.want_tax, 0) AS want_tax, COALESCE(t.gross, 0) AS gross
      FROM econ_listings l LEFT JOIN t ON t.id = l.id
      WHERE EXISTS (SELECT 1 FROM econ_wallet w WHERE w.holder = l.seller)
        AND NOT EXISTS (SELECT 1 FROM econ_ledger s WHERE s.listing = l.id AND s.kind IN ('sale', 'sale_tax')
          AND s.counterparty IS NOT NULL AND NOT EXISTS (SELECT 1 FROM econ_wallet w2 WHERE w2.holder = s.counterparty))`).all()) {
      const n = (k) => Number(r[k]);
      const sold = n('qty_start') - n('qty_left');
      const ok = n('buy_s') + n('sale_s') + n('tax_s') === -n('want_tax')
        && n('tax_s') === -n('want_tax')
        && n('buy_s') === -n('gross')
        && n('buy_q') === sold && n('sale_q') === sold
        && n('buys') === n('sales') && n('sales') === n('taxes')
        && n('cp_ok') === n('buys')
        && (r.state === 'sold' ? n('qty_left') === 0 : n('qty_left') > 0);
      if (!ok) {
        out.push({
          type: 'trade', listing: n('id'), state: r.state, sold, buy: n('buy_s'), sale: n('sale_s'), tax: n('tax_s'),
          wantTax: n('want_tax'), buyQty: n('buy_q'), saleQty: n('sale_q'),
        });
      }
    }
    return out;
  }

  // ---- readers ----

  function stateOf(holderId) {
    if (!isPosInt(holderId)) return null;
    const w = q.wallet.get(holderId);
    const passes = {};
    for (const p of q.passAll.all(holderId)) if (Number(p.n) > 0) passes[p.dept_id] = Number(p.n);
    return {
      rev: Number(w?.rev || 0),
      silver: Number(w?.silver || 0),
      pages: Number(w?.bag_pages || 1),
      items: q.itemsView.all(holderId).map(itemOut),
      passes,
      enrol: q.enrolAll.all(holderId).map((e) => ({ courseId: e.course_id, grandfathered: Number(e.grandfathered) === 1 })),
      tasksDone: Number(w?.tasks_done || 0),
      progress: progressMap(holderId),
      guideDone: !!q.guideHas.get(holderId),
    };
  }

  /**
   * The bars and read targets for econ_state, reads only: every course with a progress row, every
   * enrolled course and every course a book can be read for now, each { courseId, books, target } (target: a book of
   * its department can be read for it now), in catalogue order; YEAR's finished courses are left out.
   */
  function courseBars(holderId) {
    const h = isPosInt(holderId) ? liveHolder(holderId) : null;
    if (!h) return [];
    const prog = progressMap(holderId);
    const done = completedOf(holderId);
    const declared = !!validDepartmentId(h.department);
    const enrolled = q.enrolAll.all(holderId).map((e) => e.course_id);
    const out = [];
    for (const c of coursesForCatalog(catalogOpts)) {
      if (done.has(c.id)) continue;
      const unlocked = !c.prereq || done.has(c.prereq);
      const books = Math.min(BOOKS_PER_COURSE, Number(prog[c.id] || 0));
      const isEnrolled = enrolled.includes(c.id);
      const target = unlocked && books < BOOKS_PER_COURSE && (declared ? isEnrolled : true);
      if (!target && !isEnrolled && !(c.id in prog)) continue;
      out.push({ courseId: c.id, books, target });
    }
    return out;
  }

  /** The newest lesson books grant: { id, kind, courseId } (id: its ledger row), or null. */
  function lastLessonBooks(holderId) {
    if (!isPosInt(holderId)) return null;
    const r = q.lastLessonBooks.get(holderId);
    if (!r) return null;
    const note = String(r.note || '');
    const cut = note.lastIndexOf('#');
    const courseId = cut > 0 ? note.slice(0, cut) : null;
    const out = { id: Number(r.id), kind: r.item_kind, courseId };
    // That lesson put its course on the plan (lessonEnrolBody writes the enrolment at the lesson's own time).
    const e = courseId ? q.enrolGet.get(holderId, courseId) : null;
    if (e && Number(e.at) === Number(r.at)) out.enrolled = courseId;
    return out;
  }

  function enrolled(holderId) {
    if (!isPosInt(holderId)) return [];
    return q.enrolAll.all(holderId).map((e) => ({
      courseId: e.course_id, grandfathered: Number(e.grandfathered) === 1, at: Number(e.at),
    }));
  }

  /** The holder's open study tasks, oldest first: { seq, defId, deptId, place, created, arrivedAt }. */
  function openTasks(holderId) {
    if (!isPosInt(holderId)) return [];
    return q.taskAll.all(holderId).map((t) => ({
      seq: Number(t.seq),
      defId: t.def_id,
      deptId: t.dept_id,
      place: t.place,
      created: Number(t.created),
      arrivedAt: t.arrived_at == null ? null : Number(t.arrived_at),
    }));
  }

  /** Task caps at `at` (spec D9): { bonusLeft, readyAt } (readyAt 0 = a claim may go now). */
  function taskCaps(holderId, at) {
    if (!isPosInt(holderId) || !isTime(at)) return { bonusLeft: 0, readyAt: 0 };
    const wait = taskWait(holderId, at);
    return {
      bonusLeft: Math.max(0, TASK_BONUS_PER_DAY - claimsOn(holderId, renoDayKey(at))),
      readyAt: wait > 0 ? at + wait : 0,
    };
  }

  /** Ledger id of the holder's newest session_chest row, or null. */
  function lastSessionChest(holderId) {
    if (!isPosInt(holderId)) return null;
    const r = q.lastSessionChest.get(holderId);
    return r?.id == null ? null : Number(r.id);
  }

  function meta(k) {
    if (!isStr(k)) return null;
    const r = q.metaGet.get(k);
    return r ? r.v : null;
  }

  /** Spec 8.1 invariants over every holder (retired included), plus a few structural checks. Empty = clean. */
  function checkInvariants() {
    const problems = [];
    for (const r of db.prepare(`
      WITH w AS (SELECT holder, silver AS s FROM econ_wallet),
      l AS (SELECT holder, SUM(silver_delta) AS s FROM econ_ledger GROUP BY holder),
      h AS (SELECT holder FROM w UNION SELECT holder FROM l)
      SELECT h.holder, COALESCE(w.s, 0) AS wallet, COALESCE(l.s, 0) AS ledger
      FROM h LEFT JOIN w ON w.holder = h.holder LEFT JOIN l ON l.holder = h.holder
      WHERE COALESCE(w.s, 0) != COALESCE(l.s, 0)`).all()) {
      problems.push({ type: 'silver', holder: Number(r.holder), wallet: Number(r.wallet), ledger: Number(r.ledger) });
    }
    for (const r of db.prepare(`
      WITH a AS (SELECT holder, kind, SUM(qty) AS s FROM econ_items GROUP BY holder, kind),
      b AS (SELECT holder, item_kind AS kind, SUM(qty_delta) AS s FROM econ_ledger WHERE item_kind IS NOT NULL GROUP BY holder, item_kind),
      k AS (SELECT holder, kind FROM a UNION SELECT holder, kind FROM b)
      SELECT k.holder, k.kind, COALESCE(a.s, 0) AS items, COALESCE(b.s, 0) AS ledger
      FROM k LEFT JOIN a ON a.holder = k.holder AND a.kind = k.kind LEFT JOIN b ON b.holder = k.holder AND b.kind = k.kind
      WHERE COALESCE(a.s, 0) != COALESCE(b.s, 0)`).all()) {
      problems.push({ type: 'items', holder: Number(r.holder), kind: r.kind, items: Number(r.items), ledger: Number(r.ledger) });
    }
    for (const r of db.prepare(`
      WITH a AS (SELECT holder, dept_id, n AS s FROM econ_passes),
      b AS (SELECT holder, dept_id, SUM(pass_delta) AS s FROM econ_ledger WHERE dept_id IS NOT NULL GROUP BY holder, dept_id),
      k AS (SELECT holder, dept_id FROM a UNION SELECT holder, dept_id FROM b)
      SELECT k.holder, k.dept_id, COALESCE(a.s, 0) AS passes, COALESCE(b.s, 0) AS ledger
      FROM k LEFT JOIN a ON a.holder = k.holder AND a.dept_id = k.dept_id
      LEFT JOIN b ON b.holder = k.holder AND b.dept_id = k.dept_id
      WHERE COALESCE(a.s, 0) != COALESCE(b.s, 0)`).all()) {
      problems.push({ type: 'passes', holder: Number(r.holder), deptId: r.dept_id, passes: Number(r.passes), ledger: Number(r.ledger) });
    }
    for (const r of db.prepare(`
      SELECT i.id, i.holder, i.listing FROM econ_items i LEFT JOIN econ_listings l ON l.id = i.listing
      WHERE i.place = 'listed' AND (l.id IS NULL OR l.state != 'open' OR l.qty_left != i.qty
        OR l.seller != i.holder OR l.kind != i.kind)`).all()) {
      problems.push({ type: 'listed_row', itemId: Number(r.id), holder: Number(r.holder), listing: r.listing });
    }
    for (const r of db.prepare(`
      SELECT l.id, COUNT(i.id) AS c FROM econ_listings l
      LEFT JOIN econ_items i ON i.listing = l.id AND i.place = 'listed'
      WHERE l.state = 'open' GROUP BY l.id HAVING c != 1`).all()) {
      problems.push({ type: 'open_listing', listing: Number(r.id), rows: Number(r.c) });
    }
    for (const r of db.prepare(`
      SELECT id, holder, kind FROM econ_ledger
      WHERE (item_kind IS NULL AND qty_delta != 0) OR (dept_id IS NULL AND pass_delta != 0)`).all()) {
      problems.push({ type: 'ledger_row', ledgerId: Number(r.id), holder: Number(r.holder), kind: r.kind });
    }
    // Structural: bag slots inside the bought pages, stacks within stack size, worn rows in their own wear slot,
    // retired (merged) holders hold nothing.
    const pagesOf = new Map(db.prepare('SELECT holder, bag_pages FROM econ_wallet').all()
      .map((w) => [Number(w.holder), Number(w.bag_pages)]));
    for (const r of db.prepare('SELECT * FROM econ_items').all()) {
      const item = itemById(r.kind);
      if (!item) { problems.push({ type: 'unknown_kind', itemId: Number(r.id), kind: r.kind }); continue; }
      if (Number(r.qty) > item.stack) problems.push({ type: 'stack', itemId: Number(r.id), qty: Number(r.qty) });
      if (r.place === 'bag') {
        const n = slotCount(pagesOf.get(Number(r.holder)) || 1);
        if (r.slot == null || Number(r.slot) < 0 || Number(r.slot) >= n) {
          problems.push({ type: 'slot', itemId: Number(r.id), slot: r.slot });
        }
      } else if (r.slot != null) {
        problems.push({ type: 'slot', itemId: Number(r.id), slot: Number(r.slot), place: r.place });
      }
      if (r.place === 'worn' && (item.category !== 'wear' || item.wearSlot !== r.wear_slot)) {
        problems.push({ type: 'worn', itemId: Number(r.id), wearSlot: r.wear_slot });
      }
    }
    // A merged guest ECON has not run yet (an ECON-off merge, replayed before ECON attaches) is owed work,
    // never an invariant problem (the admin report may run while ECON is held): the same test as pendingOne.
    const PENDING_GUEST = `(h.kind = 'guest' AND NOT EXISTS (SELECT 1 FROM econ_merged m WHERE m.guest = h.id))`;
    // Bag pages (spec 6.1, 8.1): a live holder has exactly the most pages any page_buy ('page <n>') or merge_in
    // ('pages <n>') row gave it, else 1; a retired holder is back at 1 (a pending one keeps its own until the settle).
    for (const r of db.prepare(`
      SELECT w.holder, w.bag_pages AS pages, h.merged_into AS merged, (SELECT MAX(CAST(substr(l.note, instr(l.note, ' ') + 1) AS INTEGER))
        FROM econ_ledger l WHERE l.holder = w.holder AND ((l.kind = 'page_buy' AND l.note LIKE 'page %')
          OR (l.kind = 'merge_in' AND l.item_kind IS NULL AND l.note LIKE 'pages %'))) AS bought,
        CASE WHEN h.merged_into IS NOT NULL AND ${PENDING_GUEST} THEN 1 ELSE 0 END AS pending
      FROM econ_wallet w LEFT JOIN holders h ON h.id = w.holder`).all()) {
      const want = r.merged != null && !Number(r.pending) ? 1 : Math.max(1, Number(r.bought || 1));
      if (Number(r.pages) !== want) problems.push({ type: 'pages', holder: Number(r.holder), pages: Number(r.pages), ledger: want });
    }
    for (const r of db.prepare(`
      SELECT h.id FROM holders h WHERE h.merged_into IS NOT NULL AND NOT ${PENDING_GUEST} AND (
        EXISTS (SELECT 1 FROM econ_items i WHERE i.holder = h.id)
        OR EXISTS (SELECT 1 FROM econ_passes p WHERE p.holder = h.id AND p.n != 0)
        OR EXISTS (SELECT 1 FROM econ_wallet w WHERE w.holder = h.id AND w.silver != 0)
        OR EXISTS (SELECT 1 FROM econ_progress p WHERE p.holder = h.id))`).all()) {
      problems.push({ type: 'retired_not_empty', holder: Number(r.id) });
    }
    // Session chests (spec D3): one Book Chest per row, nothing else, a note naming one session once; a live holder
    // never has more session chests for a course than YEAR has sessions of it.
    for (const r of db.prepare(`
      SELECT id, holder FROM econ_ledger WHERE kind = 'session_chest'
        AND (item_kind IS NOT 'chest.book' OR qty_delta != 1 OR silver_delta != 0 OR pass_delta != 0 OR note IS NULL)`).all()) {
      problems.push({ type: 'session_chest_row', ledgerId: Number(r.id), holder: Number(r.holder) });
    }
    for (const r of db.prepare(`
      SELECT holder, note, COUNT(*) AS c FROM econ_ledger WHERE kind = 'session_chest' GROUP BY holder, note HAVING c > 1`).all()) {
      problems.push({ type: 'session_chest_twice', holder: Number(r.holder), note: r.note, rows: Number(r.c) });
    }
    for (const r of db.prepare(`
      WITH c AS (SELECT holder, substr(note, 1, instr(note, '#') - 1) AS course, COUNT(*) AS n FROM econ_ledger
        WHERE kind = 'session_chest' AND instr(note, '#') > 1 GROUP BY holder, course)
      SELECT c.holder, c.course, c.n, (SELECT COUNT(*) FROM course_sessions s WHERE s.holder = c.holder AND s.course_id = c.course) AS s
      FROM c JOIN holders h ON h.id = c.holder WHERE h.merged_into IS NULL`).all()) {
      if (Number(r.n) > Number(r.s)) {
        problems.push({ type: 'session_chest_sessions', holder: Number(r.holder), courseId: r.course, chests: Number(r.n), sessions: Number(r.s) });
      }
    }
    // Lesson books: LESSON_BOOKS bound books per row, a note naming one lesson once; a live holder never has
    // more lesson grants for a course than YEAR has sessions of it.
    for (const r of db.prepare(`
      SELECT id, holder FROM econ_ledger WHERE kind = 'lesson_books'
        AND (item_kind NOT GLOB 'book.*' OR qty_delta != ${LESSON_BOOKS} OR silver_delta != 0 OR pass_delta != 0 OR note IS NULL)`).all()) {
      problems.push({ type: 'lesson_books_row', ledgerId: Number(r.id), holder: Number(r.holder) });
    }
    for (const r of db.prepare(`
      SELECT holder, note, COUNT(*) AS c FROM econ_ledger WHERE kind = 'lesson_books' GROUP BY holder, note HAVING c > 1`).all()) {
      problems.push({ type: 'lesson_books_twice', holder: Number(r.holder), note: r.note, rows: Number(r.c) });
    }
    for (const r of db.prepare(`
      WITH c AS (SELECT holder, substr(note, 1, instr(note, '#') - 1) AS course, COUNT(*) AS n FROM econ_ledger
        WHERE kind = 'lesson_books' AND instr(note, '#') > 1 GROUP BY holder, course)
      SELECT c.holder, c.course, c.n, (SELECT COUNT(*) FROM course_sessions s WHERE s.holder = c.holder AND s.course_id = c.course) AS s
      FROM c JOIN holders h ON h.id = c.holder WHERE h.merged_into IS NULL`).all()) {
      if (Number(r.n) > Number(r.s)) {
        problems.push({ type: 'lesson_books_sessions', holder: Number(r.holder), courseId: r.course, grants: Number(r.n), sessions: Number(r.s) });
      }
    }
    // Books read per course: within 0..BOOKS_PER_COURSE, and equal to its ledger rows (a `read` row with the
    // course as note is +1; a `progress` row's note is '<courseId> <delta> <why>').
    const fromLedger = new Map();
    const addL = (holder, course, d) => {
      const k = `${holder}|${course}`;
      fromLedger.set(k, (fromLedger.get(k) || 0) + d);
    };
    for (const r of db.prepare("SELECT holder, note, COUNT(*) AS n FROM econ_ledger WHERE kind = 'read' AND note IS NOT NULL GROUP BY holder, note").all()) {
      addL(Number(r.holder), r.note, Number(r.n));
    }
    for (const r of db.prepare("SELECT holder, note FROM econ_ledger WHERE kind = 'progress' AND note IS NOT NULL").all()) {
      const [course, delta] = String(r.note).split(' ');
      const d = Number(delta);
      if (course && Number.isSafeInteger(d)) addL(Number(r.holder), course, d);
      else problems.push({ type: 'progress_row', holder: Number(r.holder), note: r.note });
    }
    const seen = new Set();
    for (const r of db.prepare('SELECT holder, course_id, books FROM econ_progress').all()) {
      const k = `${Number(r.holder)}|${r.course_id}`;
      seen.add(k);
      const b = Number(r.books);
      if (!(b >= 0 && b <= BOOKS_PER_COURSE)) problems.push({ type: 'progress_range', holder: Number(r.holder), courseId: r.course_id, books: b });
      if ((fromLedger.get(k) || 0) !== b) {
        problems.push({ type: 'progress', holder: Number(r.holder), courseId: r.course_id, books: b, ledger: fromLedger.get(k) || 0 });
      }
    }
    for (const [k, v] of fromLedger) {
      if (seen.has(k) || v === 0) continue;
      const [holder, course] = k.split('|');
      problems.push({ type: 'progress', holder: Number(holder), courseId: course, books: 0, ledger: v });
    }
    // UNR Verification Chest: one bound chest.unr per row, nothing else, at most once per holder.
    for (const r of db.prepare(`
      SELECT id, holder FROM econ_ledger WHERE kind = 'unr_chest'
        AND (item_kind IS NOT 'chest.unr' OR qty_delta != 1 OR silver_delta != 0 OR pass_delta != 0)`).all()) {
      problems.push({ type: 'unr_chest_row', ledgerId: Number(r.id), holder: Number(r.holder) });
    }
    for (const r of db.prepare(`
      SELECT holder, COUNT(*) AS c FROM econ_ledger WHERE kind = 'unr_chest' GROUP BY holder HAVING c > 1`).all()) {
      problems.push({ type: 'unr_chest_twice', holder: Number(r.holder), rows: Number(r.c) });
    }
    // PROF_ERRANDS: parcel rows move one known quest item and nothing else; reward rows pay 0..5 WB and at most one
    // book under a '<paidDay>|<day>|<profId>|<slot>' note, once per note, at most ERRAND_PAID_WB_PER_DAY paid a day.
    for (const r of db.prepare("SELECT id, holder, item_kind, qty_delta, silver_delta, pass_delta FROM econ_ledger WHERE kind = 'errand_item'").all()) {
      const qd = Number(r.qty_delta);
      if (Number(r.silver_delta) !== 0 || Number(r.pass_delta) !== 0 || (qd !== 1 && qd !== -1) || !isErrandItem(r.item_kind)) {
        problems.push({ type: 'errand_item_row', ledgerId: Number(r.id), holder: Number(r.holder) });
      }
    }
    const errandPaid = new Map();
    const errandNotes = new Set();
    for (const r of db.prepare("SELECT id, holder, item_kind, qty_delta, silver_delta, pass_delta, note FROM econ_ledger WHERE kind = 'errand_reward' ORDER BY id").all()) {
      const sd = Number(r.silver_delta), qd = Number(r.qty_delta);
      const note = typeof r.note === 'string' ? r.note : '';
      const bookOk = qd === 0 ? r.item_kind == null : itemById(r.item_kind)?.category === 'book';
      if (!(sd >= 0 && sd <= ERRAND_WB_PER_ERRAND) || Number(r.pass_delta) !== 0 || !(qd === 0 || qd === 1) || !bookOk
        || !ERRAND_REWARD_NOTE_RE.test(note)) {
        problems.push({ type: 'errand_reward_row', ledgerId: Number(r.id), holder: Number(r.holder) });
      }
      const k = `${Number(r.holder)}|${note}`;
      if (errandNotes.has(k)) problems.push({ type: 'errand_reward_twice', holder: Number(r.holder), note });
      errandNotes.add(k);
      if (sd > 0) {
        const pk = `${Number(r.holder)}|${note.split('|')[0]}`;
        errandPaid.set(pk, (errandPaid.get(pk) || 0) + 1);
      }
    }
    for (const [k, n] of errandPaid) {
      if (n > ERRAND_PAID_WB_PER_DAY) {
        const [holder, paidDay] = k.split('|');
        problems.push({ type: 'errand_paid_cap', holder: Number(holder), paidDay, rows: n });
      }
    }
    // QUAD_FUN: every quadfun row is a pure Wolf Bucks sink (silver_delta < 0, no pass); a claw row pays exactly
    // CLAW_COST for exactly one claw keepsake, a food or tip row moves no item.
    for (const r of db.prepare(`SELECT id, holder, kind, item_kind, qty_delta, silver_delta, pass_delta, dept_id FROM econ_ledger
      WHERE kind IN ('quadfun_claw', 'quadfun_food', 'quadfun_tip')`).all()) {
      const sd = Number(r.silver_delta), qd = Number(r.qty_delta);
      const itemOk = r.kind === 'quadfun_claw' ? qd === 1 && isClawItem(r.item_kind) && sd === -CLAW_COST : qd === 0 && r.item_kind == null;
      if (!(sd < 0) || Number(r.pass_delta) !== 0 || r.dept_id != null || !itemOk) {
        problems.push({ type: 'quadfun_row', ledgerId: Number(r.id), holder: Number(r.holder), kind: r.kind });
      }
    }
    // SNOW GOLEM: a golem_reward row names one defeat ('<dayKey>#<eventId>'), adds (never takes) Wolf Bucks or one
    // Golem item, and is written once per holder, defeat and item kind.
    const golemKinds = GOLEM_REWARD_ITEM_KINDS.map((k) => `'${k}'`).join(', ');
    for (const r of db.prepare(`
      SELECT id, holder, note FROM econ_ledger WHERE kind = 'golem_reward'
        AND (note IS NULL OR silver_delta < 0 OR qty_delta < 0 OR pass_delta != 0 OR dept_id IS NOT NULL
          OR (item_kind IS NOT NULL AND item_kind NOT IN (${golemKinds}))
          OR (item_kind IS NULL AND qty_delta != 0) OR (item_kind IS NOT NULL AND qty_delta != 1))`).all()) {
      problems.push({ type: 'golem_reward_row', ledgerId: Number(r.id), holder: Number(r.holder) });
    }
    for (const r of db.prepare("SELECT id, holder, note FROM econ_ledger WHERE kind = 'golem_reward' AND note IS NOT NULL").all()) {
      if (!parseGolemRewardNote(r.note)) problems.push({ type: 'golem_reward_note', ledgerId: Number(r.id), holder: Number(r.holder) });
    }
    for (const r of db.prepare(`
      SELECT holder, note, item_kind, COUNT(*) AS c FROM econ_ledger WHERE kind = 'golem_reward'
      GROUP BY holder, note, item_kind HAVING c > 1`).all()) {
      problems.push({ type: 'golem_reward_twice', holder: Number(r.holder), note: r.note, itemKind: r.item_kind, rows: Number(r.c) });
    }
    // First-10-min starter: a quest_reward row names NEVADAFIT_QUEST_ID, moves no item or pass, adds 0..NEVADAFIT_STARTER_WB
    // Wolf Bucks (0: a carried marker or a full wallet), and is written at most once per holder and quest.
    for (const r of db.prepare(`
      SELECT id, holder FROM econ_ledger WHERE kind = 'quest_reward'
        AND (note IS NULL OR note != ? OR item_kind IS NOT NULL OR qty_delta != 0 OR pass_delta != 0 OR dept_id IS NOT NULL
          OR silver_delta < 0 OR silver_delta > ?)`).all(NEVADAFIT_QUEST_ID, NEVADAFIT_STARTER_WB)) {
      problems.push({ type: 'quest_reward_row', ledgerId: Number(r.id), holder: Number(r.holder) });
    }
    for (const r of db.prepare(`
      SELECT holder, note, COUNT(*) AS c FROM econ_ledger WHERE kind = 'quest_reward'
      GROUP BY holder, note HAVING c > 1`).all()) {
      problems.push({ type: 'quest_reward_twice', holder: Number(r.holder), note: r.note, rows: Number(r.c) });
    }
    problems.push(...tradeProblems()); // market: Silver conservation per listing
    return problems;
  }

  // ---- PROF_ERRANDS (server/errands): quest parcels and hand-in rewards ----

  /** A parcel the errands module says an active errand of this holder still needs. A hook that throws answers yes. */
  function errandActive(holderId, kind) {
    const f = errandHooks?.isActiveQuestItem;
    if (typeof f !== 'function') return false;
    try { return f(holderId, kind) === true; } catch { return true; }
  }

  /** A merging guest's quest items leave with one merge_drop row per kind (they never arrive on the account). */
  function dropQuestItems(guestId, accountId, t) {
    const rows = q.itemsOf.all(guestId).filter((r) => itemById(r.kind)?.category === 'quest');
    if (!rows.length) return 0;
    ensureWalletRow(guestId);
    const byKind = new Map();
    for (const r of rows) byKind.set(r.kind, (byKind.get(r.kind) || 0) + Number(r.qty));
    for (const [kind, n] of byKind) ledger(guestId, 'merge_drop', { itemKind: kind, qty: -n, counterparty: accountId, note: 'quest', at: t });
    for (const r of rows) q.itemDel.run(r.id);
    bump(guestId);
    return rows.length;
  }

  const errandNote = (note) => (note == null ? null : String(note).slice(0, 64));

  /** One bound parcel into a free Bag slot (never Pending): refused bag_full. One errand_item row (+1). */
  function errandGrantItemBody(holderId, itemKind, at, note) {
    const no = holderRefusal(holderId);
    if (no) return no;
    const t = at === undefined ? now() : at;
    if (!isErrandItem(itemKind) || !isTime(t)) return fail('bad_args');
    ensureWalletRow(holderId);
    const plan = planPlacement(holderId, itemKind, 1, 1, 0);
    if (plan.pendingQty > 0) return fail('bag_full');
    const origin = ledger(holderId, 'errand_item', { itemKind, qty: 1, note: errandNote(note), at: t });
    applyPlacement(holderId, itemKind, 1, 0, plan, origin, t);
    bump(holderId);
    return { ok: true, kind: itemKind, ledgerId: origin };
  }

  /** One parcel of this kind back out of the Bag (or Pending), when the holder has one. -> { ok: true, removed } */
  function errandTakeItemBody(holderId, itemKind, at, note) {
    const no = holderRefusal(holderId);
    if (no) return no;
    const t = at === undefined ? now() : at;
    if (!isErrandItem(itemKind) || !isTime(t)) return fail('bad_args');
    const row = errandItemQ.oneOf.get(holderId, itemKind);
    if (!row) return { ok: true, removed: false };
    ensureWalletRow(holderId);
    ledger(holderId, 'errand_item', { itemKind, qty: -1, itemId: Number(row.id), note: errandNote(note), at: t });
    takeFrom(row, 1);
    bump(holderId);
    return { ok: true, removed: true, kind: itemKind };
  }

  /** How many of this kind the holder has in the Bag and Pending. Reads only. */
  function hasItemKind(holderId, itemKind) {
    if (!isPosInt(holderId) || !isStr(itemKind)) return 0;
    return Number(errandItemQ.count.get(holderId, itemKind)?.n || 0);
  }

  /**
   * The course Skill Book an errand of a professor of `depts` pays: an enrolled unfinished course of those departments
   * first, else an unlocked unfinished course of them, else a Tier 1 course of them; ties broken by rngInt(n).
   * Reads only. -> 'book.<courseId>' | null
   */
  function chooseErrandBook(holderId, depts, rngInt = rng) {
    if (!liveHolder(holderId) || !Array.isArray(depts)) return null;
    const pick = typeof rngInt === 'function' ? rngInt : rng;
    const deptSet = new Set(depts.filter((d) => isStr(d)));
    const done = completedOf(holderId);
    const all = [...deptSet].flatMap((d) => coursesForDepartment(d, catalogOpts)).filter((c) => courseBookId(c.id));
    const enrolledIds = new Set(q.enrolAll.all(holderId).map((e) => e.course_id));
    const tiers = [
      all.filter((c) => enrolledIds.has(c.id) && !done.has(c.id)),
      all.filter((c) => !done.has(c.id) && (!c.prereq || done.has(c.prereq))),
      all.filter((c) => Number(c.tier) === 1 || !c.prereq),
    ];
    for (const list of tiers) {
      if (!list.length) continue;
      const sorted = [...list].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      let i = Number(pick(sorted.length));
      if (!Number.isInteger(i) || i < 0 || i >= sorted.length) i = 0;
      return courseBookId(sorted[i].id);
    }
    return null;
  }

  /**
   * One hand-in's reward, as ONE errand_reward row: `silver` Wolf Bucks (0..ERRAND_WB_PER_ERRAND, 0 once the paid day
   * already has ERRAND_PAID_WB_PER_DAY paid rows, clamped to MAX_SILVER) and, with `bookKind`, one bound course Skill
   * Book (system placement: Pending when the Bag is full, never refused). A note already paid is refused.
   * -> { ok: true, silver, bookKind, bookPending } | { ok: false, code }
   */
  function errandRewardBody(holderId, opts) {
    const no = holderRefusal(holderId);
    if (no) return no;
    const { silver = 0, bookKind = null, note = null, now: at } = asOpts(opts);
    const t = at === undefined ? now() : at;
    if (!Number.isInteger(silver) || silver < 0 || silver > ERRAND_WB_PER_ERRAND || !isTime(t)) return fail('bad_args');
    if (typeof note !== 'string' || !ERRAND_REWARD_NOTE_RE.test(note)) return fail('bad_args');
    if (bookKind != null && !(itemById(bookKind)?.category === 'book' && typeof itemById(bookKind).courseId === 'string')) return fail('bad_args');
    if (q.ledgerHasKindNote.get(holderId, 'errand_reward', note)) return fail('already_paid');
    ensureWalletRow(holderId);
    const paidDay = note.slice(0, 10);
    let s = silver;
    if (s > 0 && Number(errandItemQ.paidOn.get(holderId, paidDay)?.n || 0) >= ERRAND_PAID_WB_PER_DAY) s = 0;
    s = Math.max(0, Math.min(s, silverRoom(holderId)));
    if (bookKind) {
      const g = grantBody(holderId, bookKind, 1, { bound: true, ledgerKind: 'errand_reward', silver: s, note, system: true, at: t });
      if (!g.ok) return g;
      return { ok: true, silver: g.silver, bookKind, bookPending: g.pending > 0, ledgerId: g.ledgerId };
    }
    const id = ledger(holderId, 'errand_reward', { silver: s, note, at: t });
    bump(holderId);
    return { ok: true, silver: s, bookKind: null, bookPending: false, ledgerId: id };
  }

  // ---- public API ----
  const inTx = (name, body) => (...args) => guarded(name, () => body(...args));
  const outer = (fn) => (...args) => tx(() => fn(...args));

  const grantInTx = inTx('grantInTx', grantBody);
  const openContainerInTx = inTx('openContainerInTx', openContainerBody);
  const readBookInTx = inTx('readBookInTx', readBookBody);
  const usePassInTx = inTx('usePassInTx', usePassBody);
  const wearInTx = inTx('wearInTx', wearBody);
  const unwearInTx = inTx('unwearInTx', unwearBody);
  const moveInTx = inTx('moveInTx', moveBody);
  const sortInTx = inTx('sortInTx', sortBody);
  const destroyInTx = inTx('destroyInTx', destroyBody);
  const claimPendingInTx = inTx('claimPendingInTx', claimPendingBody);
  const counterSellInTx = inTx('counterSellInTx', counterSellBody);
  const storeBuyInTx = inTx('storeBuyInTx', storeBuyBody);
  const seasonBuyInTx = inTx('seasonBuyInTx', seasonBuyBody); // WARDROBE
  const petBuyInTx = inTx('petBuyInTx', petBuyBody); // PETS
  const bindItemInTx = inTx('bindItemInTx', bindItemBody); // PETS
  const petAdminGrantInTx = inTx('petAdminGrantInTx', petAdminGrantBody); // PETS
  const golemRewardInTx = inTx('golemRewardInTx', golemRewardBody); // SNOW GOLEM
  const pageBuyInTx = inTx('pageBuyInTx', pageBuyBody);
  const spendInTx = inTx('spendInTx', spendBody);
  const quadfunSpendInTx = inTx('quadfunSpendInTx', quadfunSpendBody); // QUAD_FUN
  const enrolInTx = inTx('enrolInTx', enrolBody);
  const unenrolInTx = inTx('unenrolInTx', unenrolBody);
  const fillTasksInTx = inTx('fillTasksInTx', fillTasksBody);
  const claimTaskInTx = inTx('claimTaskInTx', claimTaskBody);
  const sessionChestInTx = inTx('sessionChestInTx', sessionChestBody);
  const readInTx = inTx('readInTx', readBody);
  const lessonBooksInTx = inTx('lessonBooksInTx', lessonBooksBody);
  const lessonEnrolInTx = inTx('lessonEnrolInTx', lessonEnrolBody);
  const guideDoneInTx = inTx('guideDoneInTx', guideDoneBody);
  const progressLaunchInTx = inTx('progressLaunchInTx', progressLaunchBody);
  const completeDueInTx = inTx('completeDueInTx', completeDueBody);
  const starterInTx = inTx('starterInTx', starterBody);
  const welcomeInTx = inTx('welcomeInTx', welcomeBody);
  const seasonGiftInTx = inTx('seasonGiftInTx', seasonGiftBody);
  const unrWelcomeInTx = inTx('unrWelcomeInTx', unrWelcomeBody);
  const unrChestInTx = inTx('unrChestInTx', unrChestBody);
  const courseRewardInTx = inTx('courseRewardInTx', courseRewardBody);
  const questRewardInTx = inTx('questRewardInTx', questRewardBody);
  const grandfatherPassInTx = inTx('grandfatherPassInTx', grandfatherBody);
  const launchInTx = inTx('launchInTx', launchBody);
  const mergeInTx = inTx('mergeInTx', mergeStepBody);
  const forgetInTx = inTx('forgetInTx', forgetBody);
  const replayMergeInTx = inTx('replayMergeInTx', replayMergeBody);

  /**
   * Replays every merge YEAR made while ECON was off, before ECON attaches: one transaction per merge,
   * in YEAR's order (merged_at, then guest id), stopping at the first failure so the order is never broken. A merge
   * that committed stays done (econ_merged); a retry resumes at the first one still pending.
   * -> { ok: true, replayed } or { ok: false, replayed, guestId, error }
   */
  function replayPendingMerges() {
    let replayed = 0;
    for (const m of pendingMerges()) {
      try {
        tx(() => replayMergeInTx(m.guestId, m.accountId, m.at));
      } catch (e) {
        return { ok: false, replayed, guestId: m.guestId, accountId: m.accountId, error: String(e?.message || e) };
      }
      replayed++;
    }
    return { ok: true, replayed };
  }
  const settleInTx = inTx('settleInTx', settleBody);
  const markArrivedInTx = inTx('markArrivedInTx', markArrivedBody);
  const clearArrivedInTx = inTx('clearArrivedInTx', clearArrivedBody);
  const clampTaskTimesInTx = inTx('clampTaskTimesInTx', clampTaskTimesBody);
  // market
  const listInTx = inTx('listInTx', listBody);
  const buyInTx = inTx('buyInTx', buyBody);
  const cancelInTx = inTx('cancelInTx', cancelBody);
  const expireDueInTx = inTx('expireDueInTx', expireDueBody);
  const removeSellerListingsInTx = inTx('removeSellerListingsInTx', removeSellerListingsBody);
  // PROF_ERRANDS (server/errands)
  const errandGrantItemInTx = inTx('errandGrantItemInTx', errandGrantItemBody);
  const errandTakeItemInTx = inTx('errandTakeItemInTx', errandTakeItemBody);
  const errandRewardInTx = inTx('errandRewardInTx', errandRewardBody);

  function markArrivedBody(holderId, seq, at) {
    const no = holderRefusal(holderId);
    if (no) return no;
    if (!isSeq(seq) || !isTime(at)) return fail('bad_args');
    if (!q.taskGet.get(holderId, seq)) return fail('no_task');
    q.taskArrive.run(at, holderId, seq);
    return { ok: true, arrivedAt: Number(q.taskGet.get(holderId, seq).arrived_at) };
  }

  /** A server clock set back: the task's arrival and creation times, if later than `at`, become `at`. */
  function clampTaskTimesBody(holderId, seq, at) {
    const no = holderRefusal(holderId);
    if (no) return no;
    if (!isSeq(seq) || !isTime(at)) return fail('bad_args');
    q.taskArriveClamp.run(at, holderId, seq, at);
    q.taskCreatedClamp.run(at, holderId, seq, at);
    return { ok: true };
  }

  function clearArrivedBody(holderId, seq) {
    const no = holderRefusal(holderId);
    if (no) return no;
    if (!isSeq(seq)) return fail('bad_args');
    q.taskLeave.run(holderId, seq);
    return { ok: true };
  }

  /**
   * The task refills this transaction has marked, run now instead of at its commit: a caller that reads the
   * holder's final rows inside its transaction (the join step's revision and debt) runs this first. The commit's own
   * flush then finds nothing left to do.
   */
  function flushRefillsInTx() {
    requireTx('flushRefillsInTx');
    flushRefills();
  }

  function ensureWalletInTx(holderId) {
    requireTx('ensureWalletInTx');
    const no = holderRefusal(holderId);
    if (no) return no;
    ensureWalletRow(holderId);
    return { ok: true, state: stateOf(holderId) };
  }

  /**
   * Idempotency (spec 9). Inside the open transaction: a req id is unique across holders. Stored for this holder: its
   * stored result (a tombstone: stale_req). Stored for ANOTHER holder (a guest whose merge into this account has not
   * run yet, for example): nothing runs, `retired`. Otherwise fn() runs (it must use *InTx functions) and a
   * { ok: true } result is stored in the same transaction. Refusals store nothing and roll back whatever fn wrote.
   * Ledger rows written by fn for this holder carry req_id.
   */
  function withRequestInTx(holderId, req, fn) {
    requireTx('withRequestInTx');
    if (!(validReq(req) || isErrandRequestId(req)) || !isPosInt(holderId) || typeof fn !== 'function') return fail('bad_args');
    if (!liveHolder(holderId)) return fail('retired');
    // Any failure to read the stored row (the read throws, e.g. an integer SQLite cannot hand
    // to JS, or the row is unreadable) is a tombstone: stale_req, nothing runs.
    let stored;
    try { stored = q.reqGet.get(req); } catch { return fail('stale_req'); }
    if (stored && Number(stored.holder) !== holderId) return fail('retired');
    // A tombstone (the result was pruned after REQUEST_TTL_MS): the action was done long ago; nothing runs again. A stored
    // result older than REQUEST_TTL_MS by its own time is one too, whether or not the hourly prune has run yet;
    // so is a time that is not a readable time, and a result that does not parse to an object. Nothing is written here;
    // the prune turns an old one into a tombstone.
    if (stored) {
      const at = typeof stored.at === 'number' ? stored.at : NaN;
      if (typeof stored.result !== 'string' || stored.result === '' || !isTime(at) || at < now() - REQUEST_TTL_MS) return fail('stale_req');
      let parsed;
      try { parsed = JSON.parse(stored.result); } catch { return fail('stale_req'); }
      // Only a success is ever stored (below), so anything else (an array, '{}', ok missing or false) is a tombstone
      // too.
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.ok === true ? parsed : fail('stale_req');
    }
    const prev = reqCtx;
    reqCtx = { holder: holderId, req };
    try {
      return guarded('withRequestInTx', () => {
        const r = fn();
        if (r && typeof r === 'object' && r.ok === true) q.reqIns.run(req, holderId, now(), JSON.stringify(r));
        return r;
      });
    } finally {
      reqCtx = prev;
    }
  }

  // The refill step runs last in every transaction on YEAR's database (ECON's own and YEAR's with ECON's
  // hooks in it). detach() takes it off again (a closed or failed attach; a later store replaces it).
  const detach = txHooks !== false && typeof yearStore.setTxHooks === 'function'
    ? yearStore.setTxHooks({
      beforeCommit: () => { flushRefills(); mergedNow.clear(); },
      afterRollback: () => { refillMarks.clear(); mergeBrought.clear(); mergedNow.clear(); commitQueue.length = 0; },
      afterCommit: runCommitQueue,
    })
    : () => {};

  // A store opened by a test or a tool standing in for a server launches at once; the server's attach launches last.
  if (launch && !launched()) tx(() => launchInTx());

  return {
    db,
    detach,
    /** The transaction to write in (YEAR's, or with txHooks: false this store's own wrapper of it). */
    tx,
    schemaVersion,
    meta,
    stateOf,
    enrolled,
    openTasks,
    taskCaps,
    lastSessionChest,
    lastLessonBooks,
    booksRead: (holderId, courseId) => (isPosInt(holderId) && isStr(courseId) ? booksRead(holderId, courseId) : 0),
    progressOf: (holderId) => (isPosInt(holderId) ? progressMap(holderId) : {}),
    targetsFor: (holderId, deptId) => (isPosInt(holderId) && isStr(deptId) ? targetsFor(holderId, deptId) : []),
    chestPlan: (holderId) => (isPosInt(holderId) ? chestPlan(holderId) : { onCourse: [], major: [], any: [], pity: false }),
    courseBars,
    counterOn: (holderId, dayKey) => (isPosInt(holderId) && isDay(dayKey) ? counterOn(holderId, dayKey) : 0),
    checkInvariants,

    ensureWalletInTx,
    flushRefillsInTx,
    ensureWallet: outer(ensureWalletInTx),
    withRequestInTx,
    withRequest: outer(withRequestInTx),
    /** Results older than olderThanMs become tombstones (spec 9); tombstones older than REQUEST_TOMB_TTL_MS go. -> results dropped */
    pruneRequests(olderThanMs = REQUEST_TTL_MS) {
      if (!Number.isFinite(olderThanMs) || olderThanMs < 0) olderThanMs = REQUEST_TTL_MS;
      return Number(tx(() => {
        q.reqPrune.run(now() - REQUEST_TOMB_TTL_MS);
        return q.reqTomb.run(now() - olderThanMs);
      }).changes);
    },
    holderIdentity, debtOf, ungranted, pendingMerges, replayPendingMerges, otherPendingInto, mergedGuest, inYearMerge,

    grantInTx, grant: outer(grantInTx),
    openContainerInTx, openContainer: outer(openContainerInTx),
    readBookInTx, readBook: outer(readBookInTx),
    usePassInTx, usePass: outer(usePassInTx),
    wearInTx, wear: outer(wearInTx),
    unwearInTx, unwear: outer(unwearInTx),
    moveInTx, move: outer(moveInTx),
    sortInTx, sort: outer(sortInTx),
    destroyInTx, destroy: outer(destroyInTx),
    claimPendingInTx, claimPending: outer(claimPendingInTx),
    counterSellInTx, counterSell: outer(counterSellInTx),
    storeBuyInTx, storeBuy: outer(storeBuyInTx),
    seasonBuyInTx, seasonBuy: outer(seasonBuyInTx), // WARDROBE
    petBuyInTx, petBuy: outer(petBuyInTx), // PETS
    bindItemInTx, bindItem: outer(bindItemInTx), // PETS
    petAdminGrantInTx, petAdminGrant: outer(petAdminGrantInTx), // PETS
    setPetHooks(hooks) {
      petHooks = hooks && typeof hooks === 'object' ? hooks : null;
      return () => { if (petHooks === hooks) petHooks = null; };
    },
    // QUAD_FUN (server/quadfun): the module's hooks, its one Wolf Bucks sink, and a savepoint for the economy module's hook
    /** Install ({ onTaskClaimInTx, onCourseSessionInTx, onMergeInTx, onForgetInTx }) or clear (null) the quadfun hooks. -> undo */
    setQuadFunHooks(hooks) {
      const h = hooks && typeof hooks === 'object' ? hooks : null;
      quadfunHooks = h;
      return () => { if (quadfunHooks === h) quadfunHooks = null; };
    },
    get quadfunHooksSet() { return quadfunHooks !== null; },
    quadfunSpendInTx,
    quadfunHookInTx: (fn, fallback = null) => (typeof fn === 'function' ? quadfunHook(fn, fallback) : fallback),
    quadfunXpDeedInTx: (holderId, key, xp, baseXp, at) => (isPosInt(holderId) && isStr(key) && isTime(at) ? quadfunXpDeed(holderId, key, xp, baseXp, at) : 0),
    golemRewardInTx, golemReward: outer(golemRewardInTx), // SNOW GOLEM
    /** SNOW GOLEM: its merge / forget hooks, a slot of their own (the pets' hooks are never touched). -> undo */
    setGolemHooks(hooks) {
      golemHooks = hooks && typeof hooks === 'object' ? hooks : null;
      return () => { if (golemHooks === hooks) golemHooks = null; };
    },
    sessionsOfCourse: (holderId, courseId) => (isPosInt(holderId) && isStr(courseId) ? Number(q.sessionsOfCourse.get(holderId, courseId)?.n || 0) : 0),
    pageBuyInTx, pageBuy: outer(pageBuyInTx),
    spendInTx,
    enrolInTx, enrol: outer(enrolInTx),
    unenrolInTx, unenrol: outer(unenrolInTx),
    fillTasksInTx, fillTasks: outer(fillTasksInTx),
    sessionChestInTx, sessionChest: outer(sessionChestInTx),
    readInTx, read: outer(readInTx),
    lessonBooksInTx, lessonBooks: outer(lessonBooksInTx),
    lessonEnrolInTx,
    guideDoneInTx, guideDone: outer(guideDoneInTx),
    progressLaunchInTx, progressLaunch: outer(progressLaunchInTx),
    completeDueInTx, completeDue: outer(completeDueInTx),
    markArrivedInTx, markArrived: outer(markArrivedInTx),
    clearArrivedInTx, clearArrived: outer(clearArrivedInTx),
    clampTaskTimesInTx, clampTaskTimes: outer(clampTaskTimesInTx),
    claimTaskInTx, claimTask: outer(claimTaskInTx),
    starterInTx, starter: outer(starterInTx),
    welcomeInTx, welcome: outer(welcomeInTx),
    seasonGiftInTx, seasonGift: outer(seasonGiftInTx),
    unrWelcomeInTx,
    unrChestInTx,
    courseRewardInTx, courseReward: outer(courseRewardInTx),
    questRewardInTx, questReward: outer(questRewardInTx),
    grandfatherPassInTx, grandfatherPass: outer(grandfatherPassInTx),
    launched, launchInTx, launch: outer(launchInTx), afterCommit,
    mergeInTx, merge: outer(mergeInTx),
    forgetInTx, forget: outer(forgetInTx),
    replayMergeInTx,
    settleInTx, settle: outer(settleInTx),

    // market
    listInTx, list: outer(listInTx),
    buyInTx, buy: outer(buyInTx),
    cancelInTx, cancel: outer(cancelInTx),
    expireDueInTx, expireDue: outer(expireDueInTx),
    removeSellerListingsInTx, removeSellerListings: outer(removeSellerListingsInTx),

    // PROF_ERRANDS (server/errands): the module's hooks and its in-transaction seam
    /** Install the errands module's hooks ({ isActiveQuestItem, onMergeInTx, onForgetInTx }), or clear them with null / {}. */
    setErrandHooks(hooks = null) {
      const h = hooks && typeof hooks === 'object' ? hooks : null;
      errandHooks = h && (typeof h.isActiveQuestItem === 'function' || typeof h.onMergeInTx === 'function'
        || typeof h.onForgetInTx === 'function')
        ? { isActiveQuestItem: typeof h.isActiveQuestItem === 'function' ? h.isActiveQuestItem : null,
          onMergeInTx: typeof h.onMergeInTx === 'function' ? h.onMergeInTx : null,
          onForgetInTx: typeof h.onForgetInTx === 'function' ? h.onForgetInTx : null }
        : null;
    },
    get errandHooksSet() { return errandHooks !== null; },
    errandGrantItemInTx,
    errandTakeItemInTx,
    errandRewardInTx, errandReward: outer(errandRewardInTx),
    hasItemKindInTx: (holderId, itemKind) => hasItemKind(holderId, itemKind),
    chooseErrandBookInTx: (holderId, depts, rngInt) => chooseErrandBook(holderId, depts, rngInt),
    marketCaps,
    marketSellers,
    marketPage,
    mine,
    history,
    median,
    soldUnseen,
    markSeen(holderId, id, opts) { return tx(() => markSeen(holderId, id, opts)); },
    ipShared,
    listingById,
    openSellers,

    logIp(holderId, dayKey, ipHash) {
      if (!isPosInt(holderId) || !isDay(dayKey) || !isStr(ipHash)) return false;
      return Number(q.ipIns.run(holderId, dayKey, ipHash).changes) === 1;
    },
    pruneIp(olderThanDays = IP_TTL_DAYS) {
      if (!Number.isFinite(olderThanDays) || olderThanDays < 0) olderThanDays = IP_TTL_DAYS;
      olderThanDays = Math.min(olderThanDays, MAX_IP_DAYS);
      const cutoff = renoDayKey(now() - olderThanDays * 86400000);
      return Number(q.ipPrune.run(cutoff).changes);
    },
  };
}
