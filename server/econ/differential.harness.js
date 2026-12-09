// ECON: a seeded, generated-history differential test (spec 6.1, 6.6, 10, 10.1).
//
// A history is a list of YEAR and ECON events over two accounts (A, B) and three guests, run with YEAR's daily cap off
// (NO_DAILY_CAP=1, the release) or on: ECON on, off, refused and held (a boot whose attach fails, then retries; faults
// on econ_merged, econ_grandfather, econ_launch_starter or econ_course_baseline that last several steps), the book gate
// on or off, creations before and after launch, declarations and major switches, course sessions and place quests (one
// quest can complete several courses: advising holds math-1 and cse-1), enrolments, task claims, chests, boxes, books,
// wear and unwear, destroy, pages, the counter and the two-account market (eligibility earned by real claims; a buy
// from a seller that is still locked), admin grants (Wolf Bucks and items, positive and negative, and Wolf Bucks set
// just under MAX_SILVER), resent requests, live and offline sign-in merges into either account (equal times included),
// guest prunes, an account deleted in chat and forgotten by the start-up reconcile, and restarts, plus seeded motifs
// around merges, grandfathered courses and held attaches. Times stand still, step forward or are set back.
//
// Every ECON action goes through the real socket paths of index.js and market.js. Each holder has tabs (fake
// connections that YEAR and ECON wrap exactly as WebSockets): YEAR binds them (year_hello, a token for a guest, a pid
// for an account); ECON adopts the open tabs at every attach (publish), joins on a holder change, and every econ frame
// runs the join step or the lock (handleRaw). Tabs walk to task places and to Joe's (YEAR's foot check and ECON's
// arrival tick).
//
// The real rate limits (no bucket is stubbed; the hub's per-socket buckets are
// the server's, and steps with no time of their own are paced by 2 s, the same in every variant); a second tab per
// holder and two frames at once on two tabs of one holder (enrol, claim, page, hello); sign-out and account switch on
// one socket, and a frame sent on it in the middle of a sign-in, sign-out or switch (before YEAR applies it: refused,
// nothing changes); the page-load sign-in (a new tab of the account says year_hello { token } of the guest); YEAR's
// socket frames for class sessions (year_class_start and year_class_answer through a mini-game, or the timed start) and
// for declarations (year_declare beside the Advisor), with ADVISOR_ENABLED=1; faults on four tables.
//
// Each history runs down every path variant:
//   - sign-in order: direct (the account says nothing before the merge), hello-first (the account's tab says
//     econ_hello before), guest-hello-first (the guest's tab says it before; live merges only);
//   - live or offline (ECON is closed for the merge and booted again right after it, so the boot replays it);
//   - settle-first (an econ frame on the holder's tab before each session, declaration and merge) or act-first;
//   - claim order: hello-first (the tab says econ_hello, then claims a task of the state it got) or claim-first (the
//     tab claims from the last state ECON pushed it, with no econ_hello: H2).
// The live variants must end with identical YEAR rows, Wolf Bucks, items, passes, enrolments, ledger and markers, both
// after the history and after a final settle of every live holder (open tasks are not compared across variants: a
// variant's extra frame may top them up earlier, and a completed or dropped course keeps its open tasks, spec 4); so
// must the offline variants among themselves, and a second run of the first offline variant must be
// identical, open tasks included.
//
// The oracle is derived from the history alone, never from ECON's tables or results: a model of ECON's rules fed with
// YEAR's facts (holders, majors, sessions, completions, which socket is bound to which holder) and with the touches the
// variant makes. ECON launches at the first attach that completes (J1), the launch snapshot, the grandfather
// pass and gate_on_at at its end (J4); the model draws tasks with its own implementation of spec 4's rule and decides
// class starts (canStart) and book reads with its own eligibility rules (spec D4, D6), never with shared/econ.js's
// nextTasks or ECON's canStart; it keeps every holder's Wolf Bucks (grants clamped at MAX_SILVER, merges capped, pages,
// fees and taxes) and passes. Every grant row ECON wrote (kind, item, quantity, Wolf Bucks and note; zero-delta markers
// included) must be exactly the model's, as a multiset; ECON's open tasks, enrolments, Wolf Bucks and passes must equal
// the model's after every step; every claim, read, enrolment, page and class start answers as the model says; a tab's
// pushed tasks must be the model's when it claims; every hold has a fault behind it, and the report's held windows
// (J6: start, end, reason) are exactly the model's. A run of YEAR alone (no ECON) must give the same holders (sessions
// and completions follow ECON's book rule while it is attached, by design). checkInvariants() is clean.
//
// Books that pass courses: without the dormant gate every counted lesson gives LESSON_BOOKS bound Skill Books, a book
// read counts for a course (the model's own targets and default pick), YEAR completes a course at BOOKS_PER_COURSE
// books (checked against the model's prediction at every read, lesson, quest, merge and attach), a merge adds the
// guest's books, and the first attach runs the books launch pass.
//
// This module is the harness (generator, runner, oracle, comparison); differential.test.js runs it, spread over worker
// threads (each worker imports this module and runs a slice of the seeds).
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { Bucket, makeBuckets } from '../core/ratelimit.js';
import { attachYear } from '../year/index.js';
import { GUEST_TTL_MS } from '../year/store.js';
import { loadYearCampus } from '../year/campus.js';
import { createLessonRegistry } from '../year/lessons/index.js';
import { attachEcon } from './index.js';
import { adjust } from './admin.js';
import { openEconStore } from './store.js';
import { BOOKS_PER_COURSE, courseById, coursesForDepartment, levelOfXp, renoDayKey, selectNextDepartmentCourse, validDepartmentId } from '../../shared/academics.js';
import { CLASS_STEPS_PER_SESSION } from '../../shared/class-games.js';
import {
  COUNTER, COURSE_REWARD, LESSON_BOOKS, MARKET, MARKET_PLACE, MAX_ENROLLED, MAX_SILVER, MERGE_SILVER_CAP, OPEN_TASKS, OWNER_ANSWERS, PAGE_PRICES, PASS_CAP,
  STARTER_GRANT, TASK_BONUS_PER_DAY, TASK_DWELL_MS, TASK_MIN_GAP_MS, TASK_POOLS, TASK_REWARD, WELCOME_SILVER, courseBookId,
  courseOfBook, itemById, renoWeekKey, storeRack,
} from '../../shared/econ.js';

const campus = loadYearCampus();
const DAY = 86_400_000;
const T0 = 1_700_000_000_000;
// The YEAR both runners attach never sets CREDITS_120, so it runs the base catalogue whatever the process env says; the
// oracle's course lists and tiers use the same one.
const YEAR_CATALOG = Object.freeze({ credits120: false });
const ACCOUNTS = ['A', 'B'];
const GUESTS = ['G1', 'G2', 'G3'];
const WHO = [...ACCOUNTS, ...GUESTS];
const DEPTS = ['math', 'cse', 'nres'];
const COURSES = ['math-1', 'math-2', 'cse-1', 'nres-1'];
const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const tokenOf = (w) => `diff${w}token000000000000000000`.slice(0, 30);
const pidOf = (w) => `pid-${w}`;
const isAccount = (w) => ACCOUNTS.includes(w);
// Steps with no time of their own that send frames move the clock this far first, in every variant alike, so the real
// rate limits (ECON's per-holder action bucket, 6/s with a burst of 12; the market's reads, 2/s, burst 4; YEAR's
// per-socket hello and action buckets) refill between steps. A `rate` answer is a failure. A clock set back stalls
// every bucket (core/ratelimit.js refills only once the clock passes its last refill), so once STALL_STEPS steps have
// run behind the clock's high-water mark (the setback step and the one after it, e.g. a claim too soon after a
// setback), the next step first waits until the clock passes the mark (long run seed 23890: a 60 s setback, then
// replayed frames drained the holder's action bucket). It counts steps, never frames, so every variant keeps the same
// clock; the model follows it.
const PACE_MS = 2000;
const STALL_STEPS = 2;
const PACED = new Set(['tab', 'jfault', 'enrol', 'unenrol', 'claim', 'open', 'read', 'wear', 'sell', 'destroy', 'unwear', 'page', 'trade',
  'list', 'buy', 'declare', 'dup', 'signout', 'switch', 'merge', 'session']);
const FAULT_TABLES = ['econ_merged', 'econ_grandfather', 'econ_launch_starter', 'econ_course_baseline', 'econ_meta'];
// Reads that fail at every attach step (J3: a hold, never a refusal): the schema check's sqlite_master and
// econ_meta reads, and every later read of econ_meta.
const READ_FAULTS = ['econ_meta', 'sqlite_master'];
// The launch step's own econ_meta writes (a write fault on econ_meta hits only these: the held window and forget keys
// stay writable, so the model's held windows and forgets are unchanged by it).
const LAUNCH_META_KEYS = ['econ_launch_at', 'welcome_max_holder', 'gate_on_at'];
// The join step's revision read (index.js walletRev): a read fault here fails a join and nothing else (K3).
const JOIN_REV_SQL = 'SELECT rev FROM econ_wallet WHERE holder = ?';

/** FNV-1a, unsigned 32-bit (the oracle's own copy of spec 4's hash). */
function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

/**
 * The oracle's task draw, written from spec 4 (not shared/econ.js's nextTasks): task n (seq + 1, seq + 2, ...) takes
 * the department at (n + FNV-1a("holder|dept")) mod the number of departments, in enrolment order, and the pool entry at
 * FNV-1a("holder|n") mod the pool size, moved forward to the first entry whose place no other open task uses (the entry
 * itself when every place is used).
 */
function drawTasks(holderId, seq, deptIds, open, count) {
  const out = [];
  if (!deptIds.length || count <= 0) return out;
  const used = new Set(open.map((t) => t.place));
  const offset = fnv1a(`${holderId}|dept`);
  for (let k = 1; k <= Math.min(count, OPEN_TASKS); k++) {
    const n = seq + k, deptId = deptIds[(n + offset) % deptIds.length], pool = TASK_POOLS[deptId];
    let at = fnv1a(`${holderId}|${n}`) % pool.length;
    for (let j = 0; j < pool.length; j++) { const c = (at + j) % pool.length; if (!used.has(pool[c].place)) { at = c; break; } }
    used.add(pool[at].place);
    out.push({ seq: n, deptId, place: pool[at].place });
  }
  return out;
}

/** The market's fee and tax (spec 7): ceil(qty * unit * percent / 100), at least 1. */
const percentOf = (qty, unit, percent) => Math.max(1, Math.floor((qty * unit * percent + 99) / 100));

/** Mini-game lessons for the harness's courses: three quiz steps each, the right choice is the one named "Right". */
const LESSONS = createLessonRegistry(Object.fromEntries(COURSES.map((id) => [id,
  Array.from({ length: courseById(id).sessionsRequired }, (_, k) => ({
    courseId: id, session: k + 1, title: `${id} session ${k + 1}`, skill: 'The differential harness lesson.',
    brief: 'A fixed lesson for the differential harness.', source: 'differential harness',
    steps: Array.from({ length: CLASS_STEPS_PER_SESSION }, (_, j) => ({
      type: 'quiz', prompt: `${id} session ${k + 1} step ${j + 1}`, choices: ['Right', 'Wrong one', 'Wrong two', 'Wrong three'],
      answer: 0, hint: 'The first one.', explanation: 'Right is right.',
    })),
  }))])));

export const VARIANTS = [
  { name: 'direct/live/act-first/claim-first', signIn: 'direct', offline: false, settleFirst: false, claimHello: false },
  { name: 'hello-first', signIn: 'hello', offline: false, settleFirst: false, claimHello: true },
  { name: 'guest-hello-first', signIn: 'guestHello', offline: false, settleFirst: false, claimHello: false },
  { name: 'settle-first', signIn: 'direct', offline: false, settleFirst: true, claimHello: true },
  { name: 'claim-hello/live', signIn: 'direct', offline: false, settleFirst: false, claimHello: true },
  { name: 'offline replay', signIn: 'direct', offline: true, settleFirst: false, claimHello: false },
  { name: 'hello-first/offline/settle-first', signIn: 'hello', offline: true, settleFirst: true, claimHello: true },
  { name: 'offline/settle-first', signIn: 'direct', offline: true, settleFirst: true, claimHello: false },
];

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

/**
 * A history from a seed: { cap, steps }. The generator keeps a small model only to make steps that can run; no step
 * needs it to (the runner checks what happened). It never makes a merge while a fault is armed (a live merge would be
 * refused while an offline one goes through: a different YEAR, not a different path). A negative admin grant or a
 * destroy is made only on an account and only right after a grant that covers it (the oracle never needs an item count).
 */
export function generate(seed) {
  const rnd = mulberry32(seed);
  const pick = (xs) => xs[Math.floor(rnd() * xs.length)];
  const steps = [];
  const created = new Set(), merged = new Set(), pruned = new Set(), forgotten = new Set();
  const focus = {};
  const course = (w) => (rnd() < 0.7 ? focus[w] : pick(COURSES));
  let econ = 'none';
  let fault = false, pending = false, readFault = false;
  const cap = rnd() < 0.3 ? '0' : '1';
  const len = 14 + Math.floor(rnd() * 30);
  const bootTo = () => (fault && (pending || readFault) ? 'held' : 'on');
  const gate = () => (rnd() < 0.4 ? 1 : 0);
  // A class session through YEAR's socket (the mini-game, or the timed start), or YEAR's store directly.
  const via = () => { const r = rnd(); return r < 0.35 ? { via: 'socket' } : r < 0.5 ? { via: 'timer' } : {}; };
  // A fault at an attach step: a write fault on the replay's or the launch's tables, or a read fault on
  // sqlite_master or econ_meta (every attach step that reads them).
  const faultStep = (writeOnly = false) => {
    const r = rnd();
    if (!writeOnly && r < 0.3) { readFault = true; return { op: 'fault', read: pick(READ_FAULTS) }; }
    readFault = false;
    return { op: 'fault', table: r < 0.65 ? 'econ_merged' : pick(FAULT_TABLES.slice(1)) };
  };
  while (steps.length < len) {
    const live = [...created].filter((w) => !merged.has(w) && !pruned.has(w) && !forgotten.has(w));
    const accts = live.filter(isAccount);
    const guestsLive = GUESTS.filter((g) => live.includes(g));
    const options = [];
    const add = (w, f) => options.push([w, f]);
    const dts = [0, 1, 60_000, DAY, DAY, -60_000];
    if (created.size < WHO.length) {
      add(2, () => { const w = pick(WHO.filter((x) => !created.has(x))); created.add(w); focus[w] = pick(COURSES); return { op: 'create', who: w }; });
    }
    add(1.4, () => {
      const choices = econ === 'none' ? ['on'] : econ === 'on' ? ['off', 'refused', 'on'] : ['on', 'on', econ === 'off' ? 'refused' : 'off'];
      // (an unreadable database is a hold, not a refusal: no refusal is drawn while a read fault is armed)
      const mode = pick(readFault ? choices.filter((m) => m !== 'refused').concat(['on']) : choices);
      const s = { op: 'econ', mode, gate: gate() };
      if (mode === 'on') { econ = bootTo(); if (econ === 'on') pending = false; } else econ = mode;
      return s;
    });
    if (live.length) {
      add(2, () => ({ op: 'declare', who: pick(live), dept: pick(DEPTS), ...(rnd() < 0.5 ? { via: 'socket' } : {}) }));
      add(3.2, () => { const w = pick(live); return { op: 'session', who: w, course: course(w), dt: pick(dts), ...via() }; });
      add(1.2, () => { const w = pick(live); return { op: 'quest', who: w, course: course(w), dt: pick(dts) }; });
      add(0.5, () => {
        const open = rnd() < 0.6;
        return { op: 'tab', who: pick(live), open, ...(open && rnd() < 0.5 ? { hello: true } : {}), ...(open && rnd() < 0.35 ? { second: true } : {}) };
      });
    }
    if (accts.length) {
      // Sign-out on one socket (to a guest the browser holds, maybe gone, or to none), and an account switch.
      add(0.3, () => {
        const a = pick(accts);
        const to = guestsLive.length && rnd() < 0.6 ? pick(guestsLive) : rnd() < 0.5 ? pick(GUESTS) : null;
        return { op: 'signout', who: a, to, mid: rnd() < 0.4 };
      });
      if (accts.length === 2) add(0.25, () => { const a = pick(accts); return { op: 'switch', who: a, to: accts.find((x) => x !== a), mid: rnd() < 0.4 }; });
    }
    if (econ === 'on' && live.length) {
      add(0.8, () => ({ op: 'enrol', who: pick(live), course: pick(COURSES), replay: rnd() < 0.2 }));
      add(0.3, () => {
        const w = pick(live), c = pick(COURSES);
        return rnd() < 0.5 ? [{ op: 'enrol', who: w, course: c }, { op: 'unenrol', who: w, course: c }] : { op: 'unenrol', who: w, course: c };
      });
      add(0.7, () => {
        const w = pick(live);
        const r = rnd();
        if (r < 0.5) return { op: 'adjust', who: w, silver: pick([1, 51, 101, 400]) };
        if (r < 0.65) return { op: 'adjust', who: w, kind: pick(['book.math', 'chest.book', 'box.wear']), qty: pick([1, 2]) };
        if (r < 0.8 && isAccount(w)) return [{ op: 'adjust', who: w, silver: 300 }, { op: 'adjust', who: w, silver: -pick([1, 300]) }];
        if (r < 0.9 && isAccount(w)) return [{ op: 'adjust', who: w, kind: 'book.cse', qty: 2 }, { op: 'adjust', who: w, kind: 'book.cse', qty: -1 }];
        if (isAccount(w)) return [{ op: 'adjust', who: w, kind: 'book.nres', qty: 1 }, { op: 'destroy', who: w, kind: 'book.nres', replay: rnd() < 0.3 }];
        return { op: 'adjust', who: w, silver: 51 };
      });
      add(0.6, () => { const s = { op: 'restart', gate: gate() }; econ = bootTo(); return s; });
      add(1.0, () => ({ op: 'claim', who: pick(live) }));
      add(1.3, () => {
        const w = pick(live), then = pick(['keep', 'read', 'read', 'sell', 'wear', 'trade']);
        const open = { op: 'open', who: w, replay: rnd() < 0.2 };
        if (then === 'keep') return open;
        if (then === 'wear') {
          return [{ op: 'adjust', who: w, kind: 'box.wear', qty: 1 }, { ...open, replay: false }, { op: 'wear', who: w, replay: rnd() < 0.2 },
            ...(rnd() < 0.6 ? [{ op: 'unwear', who: w, replay: rnd() < 0.2 }] : [])];
        }
        if (then === 'trade') {
          const b = accts.find((x) => x !== w);
          return b && isAccount(w) ? [open, { op: 'trade', seller: w, buyer: b, cancel: rnd() < 0.3 }] : open;
        }
        return [open, { op: then, who: w, replay: rnd() < 0.2 }];
      });
      add(0.35, () => {
        const w = pick(live), n = rnd() < 0.7 ? 1 : 2;
        return [{ op: 'adjust', who: w, silver: PAGE_PRICES[1] + (n === 2 ? PAGE_PRICES[2] : 0) }, ...Array.from({ length: n }, () => ({ op: 'page', who: w }))];
      });
      // Two frames at once on two tabs of one holder.
      add(0.5, () => {
        const w = pick(live), kind = pick(['enrol', 'enrol', 'page', 'hello', 'claim']);
        if (kind === 'page') return [{ op: 'adjust', who: w, silver: PAGE_PRICES[1] }, { op: 'dup', who: w, kind }];
        return { op: 'dup', who: w, kind, course: pick(COURSES) };
      });
      // MAX_SILVER: the holder's Wolf Bucks set just under the ceiling, then grants that clamp (and refusals that keep it).
      add(0.2, () => {
        const w = pick(live);
        return [{ op: 'adjust', who: w, fill: pick([0, 10, 60, 120]) }, ...pick([
          [{ op: 'claim', who: w }, { op: 'claim', who: w }],
          [{ op: 'declare', who: w, dept: pick(DEPTS) }, { op: 'quest', who: w, course: focus[w], dt: 1 }],
          [{ op: 'adjust', who: w, silver: 400 }, { op: 'page', who: w }],
          [{ op: 'open', who: w, replay: false }, { op: 'sell', who: w, replay: false }],
        ])];
      });
    }
    // A join that fails at one of its entries (a new tab's binding, then its first frame or hello; a
    // repeat hello; an account switch on a socket, by its year_hello or by YEAR's tick), by a read fault or a write
    // fault, then the fault goes and the socket joins.
    if (econ === 'on' && !fault && live.length) {
      // (a repeat hello follows a hello that joined: it has nothing left to write, so its fault is a read fault)
      add(0.6, () => {
        const w = pick(live), entry = pick(['bind', 'bind', 'hello']);
        return { op: 'jfault', who: w, entry, kind: entry === 'hello' || rnd() < 0.5 ? 'read' : 'write', then: pick(['frame', 'hello']), ...(rnd() < 0.5 ? { others: true } : {}) };
      });
      // One read fails, the k-th of the attempt (before, inside or after the join's transaction).
      add(0.6, () => {
        const w = pick(live), entry = pick(['bind', 'hello']);
        return { op: 'jfault', who: w, entry, kind: 'nth', nth: 1 + Math.floor(rnd() * 40), ...(rnd() < 0.5 ? { others: true } : {}) };
      });
      if (accts.length === 2) {
        // An account switch on one socket: a read fault, or a write fault with something owed by the account switched to.
        add(0.6, () => {
          const w = pick(accts), to = accts.find((x) => x !== w), c = pick(['math-1', 'cse-1', 'nres-1']), tick = rnd() < 0.5 ? { tick: true } : {};
          if (rnd() < 0.5) return { op: 'jfault', who: w, entry: 'switch', kind: 'read', ...tick };
          return [{ op: 'declare', who: to, dept: courseById(c).deptId }, { op: 'enrol', who: to, course: c }, { op: 'tab', who: to, open: false }, { op: 'tab', who: to, open: false }, { op: 'econ', mode: 'off' },
            ...Array.from({ length: 4 }, () => ({ op: 'session', who: to, course: c, dt: DAY })), { op: 'quest', who: to, course: c, dt: 1 },
            { op: 'econ', mode: 'on', gate: gate() }, { op: 'jfault', who: w, entry: 'switch', kind: 'write', ...tick }];
        });
      }
    }
    // A class session that uses a pass (the gate on, a book read for a course enrolled with no session yet).
    if (econ === 'on' && !fault && live.length) {
      add(0.15, () => {
        const w = pick(live), c = pick(['math-1', 'cse-1', 'nres-1']), d = courseById(c).deptId;
        return [{ op: 'declare', who: w, dept: d }, { op: 'enrol', who: w, course: c }, { op: 'adjust', who: w, kind: `book.${d}`, qty: 1 },
          { op: 'read', who: w }, { op: 'restart', gate: 1 }, { op: 'session', who: w, course: c, dt: 1, ...via() }];
      });
    }
    // A join with something to write when the fault is there: a completion YEAR wrote with ECON off (four sessions and the
    // course's quest) leaves an enrolment
    // to remove (the holder's tabs closed first, so no adoption settles it at the boot), or a guest new since the boot
    // (no wallet row yet).
    if (econ === 'on' && !fault && live.length) {
      add(0.3, () => {
        const w = pick(live), c = pick(['math-1', 'cse-1', 'nres-1']);
        return [{ op: 'declare', who: w, dept: courseById(c).deptId }, { op: 'enrol', who: w, course: c }, { op: 'tab', who: w, open: false }, { op: 'tab', who: w, open: false }, { op: 'econ', mode: 'off' },
          ...Array.from({ length: 4 }, () => ({ op: 'session', who: w, course: c, dt: DAY })), { op: 'quest', who: w, course: c, dt: 1 },
          { op: 'econ', mode: 'on', gate: gate() }, { op: 'jfault', who: w, entry: 'bind', kind: 'write', then: pick(['frame', 'hello']) }];
      });
    }
    if (econ === 'on' && !fault && created.size < WHO.length && GUESTS.some((g) => !created.has(g))) {
      add(0.15, () => {
        const g = pick(GUESTS.filter((x) => !created.has(x)));
        created.add(g); focus[g] = pick(COURSES);
        return [{ op: 'create', who: g, noTab: true }, { op: 'jfault', who: g, entry: 'bind', kind: pick(['write', 'read']), then: pick(['frame', 'hello']) }];
      });
    }
    // Motifs: short sequences around merges, grandfathered courses and stale enrolments, drawn from the seed.
    if (econ === 'on' && !fault && accts.length) {
      const a = pick(accts);
      if (guestsLive.length) {
        // An ECON-off merge, a held boot, the heal and retry, then the account's own place quest at the
        // merge's millisecond.
        add(0.2, () => {
          const c = focus[a], g = pick(guestsLive);
          merged.add(g);
          return [...Array.from({ length: 4 }, () => ({ op: 'session', who: a, course: c, dt: 1 })), { op: 'econ', mode: 'off' },
            { op: 'merge', guest: g, into: a, dt: 10_000 }, { op: 'fault' }, { op: 'econ', mode: 'on', gate: gate() }, { op: 'heal' }, { op: 'retry' },
            { op: 'quest', who: a, course: c, dt: 0 }];
        });
        // MAX_SILVER at a merge: the carried Wolf Bucks (and a page refund) clamp at the ceiling.
        add(0.15, () => {
          const g = pick(guestsLive);
          merged.add(g);
          // Half the time both bought a page first (the account's first carry refunds the smaller bag's pages: that
          // refund clamps too; as in the fixed 'MAX_SILVER').
          const pages = rnd() < 0.5 ? [{ op: 'adjust', who: g, silver: 2000 }, { op: 'page', who: g }, { op: 'adjust', who: a, silver: 2000 },
            { op: 'page', who: a }] : [];
          return [...pages, { op: 'adjust', who: g, silver: 400 }, { op: 'adjust', who: a, fill: pick([0, 50, pages.length ? 100 : 200]) },
            { op: 'merge', guest: g, into: a, dt: 1000 }];
        });
      }
      if (guestsLive.length >= 2) {
        // The later guest holds more and merges first with ECON off; the earlier one signs in live at the
        // same millisecond after a held boot.
        add(0.2, () => {
          const [lo, hi] = guestsLive.slice(0, 2);
          merged.add(lo); merged.add(hi);
          return [{ op: 'adjust', who: lo, silver: 1 }, { op: 'adjust', who: hi, silver: pick([101, 400]) }, { op: 'econ', mode: 'off' },
            { op: 'merge', guest: hi, into: a, dt: 1000 }, { op: 'fault' }, { op: 'econ', mode: 'on', gate: gate() }, { op: 'heal' }, { op: 'retry' },
            { op: 'merge', guest: lo, into: a, dt: 0 }];
        });
      }
      // Two courses grandfathered by the gate (advising holds math-1 and cse-1; nres-1
      // sometimes too), a major declared with ECON off, then one quest completes both with ECON on (or a fourth session
      // completes one).
      add(0.3, () => {
        const third = rnd() < 0.4;
        const fourth = rnd() < 0.3;
        const pre = fourth
          ? [{ op: 'quest', who: a, course: 'math-1', dt: 0 }, ...Array.from({ length: 3 }, () => ({ op: 'session', who: a, course: 'math-1', dt: DAY }))]
          : Array.from({ length: 4 }, () => [{ op: 'session', who: a, course: 'cse-1', dt: DAY }, { op: 'session', who: a, course: 'math-1', dt: 0 }]).flat();
        return [{ op: 'econ', mode: 'off' }, ...pre, ...(third ? [{ op: 'session', who: a, course: 'nres-1', dt: 1 }] : []),
          { op: 'econ', mode: 'on', gate: 1 }, { op: 'econ', mode: 'off' }, { op: 'declare', who: a, dept: 'math' },
          { op: 'econ', mode: 'on', gate: 1 },
          fourth ? { op: 'session', who: a, course: 'math-1', dt: DAY } : { op: 'quest', who: a, course: 'math-1', dt: 1 }];
      });
      if (accts.length === 2) {
        const b = accts.find((x) => x !== a);
        // Market eligibility by real claims (level 5, 48 h, 10 own tasks).
        add(0.25, () => {
          const d = pick(DEPTS), c = { math: 'math-1', cse: 'cse-1', nres: 'nres-1' }[d];
          return [{ op: 'declare', who: a, dept: d }, { op: 'enrol', who: a, course: c }, { op: 'wait', dt: 2 * DAY },
            ...Array.from({ length: 10 }, () => ({ op: 'claim', who: a })),
            ...(rnd() < 0.7 ? [{ op: 'adjust', who: a, kind: 'book.math', qty: 2 }, { op: 'trade', seller: a, buyer: b, cancel: rnd() < 0.25 }] : [])];
        });
        add(0.3, () => [{ op: 'adjust', who: a, kind: 'book.math', qty: 2 }, { op: 'declare', who: b, dept: pick(DEPTS) },
          { op: 'trade', seller: a, buyer: b, cancel: rnd() < 0.25 }]);
        // A buy from a seller ECON has not settled since a boot (its tab closed; a completion YEAR wrote with ECON off
        // left a stale enrolment): the buy settles the seller first (market onBuy). The seller earns the
        // market first (declared, 48 h, 10 own claims) and the buyer declares (level 5), as in the fixed history, or
        // the listing is refused and the buy never runs.
        add(0.2, () => [{ op: 'declare', who: a, dept: pick(DEPTS) }, { op: 'declare', who: b, dept: pick(DEPTS) },
          { op: 'enrol', who: a, course: focus[a] }, { op: 'wait', dt: 2 * DAY }, ...Array.from({ length: 10 }, () => ({ op: 'claim', who: a })),
          { op: 'adjust', who: a, kind: 'book.math', qty: 1 }, { op: 'list', who: a }, { op: 'tab', who: a, open: false },
          { op: 'econ', mode: 'off' }, { op: 'quest', who: a, course: focus[a], dt: 1 },
          ...Array.from({ length: 4 }, () => ({ op: 'session', who: a, course: focus[a], dt: 17 * 3600_000 })),
          { op: 'econ', mode: 'on', gate: 0 }, { op: 'buy', who: b, seller: a }]);
        // A listing of one or two books, bought in part, and the rest sold, cancelled or expired (by the
        // market's sweep, or while ECON is held: the listing stays open until an attach completes, K2).
        add(0.3, () => {
          const d = pick(DEPTS), c = { math: 'math-1', cse: 'cse-1', nres: 'nres-1' }[d];
          const qty = rnd() < 0.7 ? 2 : 1;
          const pre = [{ op: 'declare', who: a, dept: d }, { op: 'declare', who: b, dept: pick(DEPTS) }, { op: 'enrol', who: a, course: c },
            { op: 'wait', dt: 2 * DAY }, ...Array.from({ length: 10 }, () => ({ op: 'claim', who: a })),
            { op: 'adjust', who: a, kind: 'book.math', qty }, { op: 'list', who: a, qty }];
          if (qty === 2) pre.push({ op: 'buy', who: b, seller: a, bq: 1, keep: true });
          const end = pick(['sold', 'cancel', 'expire', 'expire held']);
          if (end === 'sold') return [...pre, { op: 'buy', who: b, seller: a, bq: 1 }];
          if (end === 'cancel') return [...pre, { op: 'buy', who: b, seller: a, cancel: true }];
          if (end === 'expire') return [...pre, { op: 'wait', dt: MARKET.expiryMs }, { op: 'sweep' }, { op: 'buy', who: b, seller: a, bq: 1 }];
          // (held at the schema check by a read fault, or at the launch step by the gate's own write, the last step)
          const held = rnd() < 0.5 ? [{ op: 'fault', read: pick(READ_FAULTS) }, { op: 'restart', gate: gate() }] : [{ op: 'fault', table: 'econ_meta' }, { op: 'restart', gate: 1 }];
          return [...pre, { op: 'wait', dt: MARKET.expiryMs }, ...held, { op: 'sweep' }, { op: 'heal' }, { op: 'retry' }, { op: 'buy', who: b, seller: a, bq: 1 }];
        });
      }
    }
    if (accts.includes('B') && econ !== 'none' && !fault && rnd() < 0.05) add(0.2, () => { forgotten.add('B'); return [{ op: 'forget', who: 'B' }, { op: 'restart', gate: gate() }]; });
    const pruneable = GUESTS.filter((g) => live.includes(g));
    if (pruneable.length) add(0.25, () => { const g = pick(pruneable); pruned.add(g); return { op: 'prune', guest: g }; });
    if (!fault && accts.length && guestsLive.length) {
      add(1.8, () => {
        const g = pick(guestsLive);
        merged.add(g);
        if (econ !== 'on') pending = true;
        return { op: 'merge', guest: g, into: pick(accts), dt: pick([0, 0, 60_000]), ...(rnd() < 0.25 ? { via: 'pageload' } : {}), ...(rnd() < 0.2 ? { mid: true } : {}) };
      });
    }
    if (econ !== 'none' && !fault) {
      add(0.7, () => {
        fault = true;
        const f = faultStep();
        const boot = econ === 'on' ? { op: 'restart', gate: gate() } : { op: 'econ', mode: 'on', gate: gate() };
        econ = bootTo();
        return [f, boot];
      });
    }
    // A tab at Joe's across Reno midnight (the tick pushes the new day's state).
    if (econ === 'on' && !fault && live.length) add(0.3, () => ({ op: 'midnight', who: pick(live), after: pick([0, 500, 60_000]) }));
    // A wait past YEAR's guest TTL before a faulted restart. Every live guest is stale at that attach; a
    // held one prunes none, the attach that completes prunes them (after its commit), unless the clock was set back.
    if (econ !== 'none' && !fault && guestsLive.length) {
      add(0.2, () => {
        fault = true;
        const out = guestsLive.map((g) => ({ op: 'tab', who: g, open: false }));
        // Half of them arm a write fault on econ_meta and turn the gate on: when gate_on_at is not yet recorded, the
        // attach fails at that write in its final transaction, after YEAR's hooks are installed (the case an attach that
        // pruned at its hook install got wrong); when it is, the attach completes and prunes.
        const late = rnd() < 0.5;
        const f = late ? (readFault = false, { op: 'fault', table: 'econ_meta' }) : faultStep();
        out.push({ op: 'wait', dt: 61 * DAY }, f, { op: econ === 'on' ? 'restart' : 'econ', ...(econ === 'on' ? {} : { mode: 'on' }), gate: late ? 1 : gate() });
        econ = bootTo();
        // The clock set back (a corrected jump) holds for two steps (STALL_STEPS): right before the retry.
        const back = rnd() < 0.4, retry = rnd() < 0.6;
        if (retry) out.push({ op: 'heal' });
        if (back) out.push({ op: 'wait', dt: -61 * DAY + pick([0, 60_000, DAY]) });
        else for (const g of guestsLive) pruned.add(g);
        if (retry) { out.push({ op: 'retry' }); fault = false; readFault = false; if (econ === 'held') { econ = 'on'; pending = false; } }
        return out;
      });
    }
    // A fault armed before ECON's first boot (J1, J4): the first attach fails in its launch step when the launch writes
    // to the table (a declared holder, a completion, a merge, a course under way with the gate on), so ECON launches at
    // the first attach that completes.
    if (econ === 'none' && !fault) {
      add(0.4, () => {
        fault = true;
        if (rnd() < 0.25) { readFault = true; return { op: 'fault', read: pick(READ_FAULTS) }; }
        return { op: 'fault', table: pick(FAULT_TABLES) };
      });
    }
    if (fault) add(0.9, () => { fault = false; readFault = false; return { op: 'heal' }; });
    if (econ === 'held') add(1.2, () => { if (!fault) { econ = 'on'; pending = false; } return { op: 'retry' }; });
    const total = options.reduce((s, [w]) => s + w, 0);
    let r = rnd() * total, f = options[options.length - 1][1];
    for (const [w, fn] of options) { if ((r -= w) < 0) { f = fn; break; } }
    const s = f();
    if (Array.isArray(s)) steps.push(...s); else steps.push(s);
  }
  return { cap, steps };
}

// ---- the world: a stub hub with joins and ticks, tabs, a chat store ----

function makeHub(now) {
  const joins = new Set(), ticks = new Set();
  const hub = {
    conns: new Map(), stats: { msgsIn: 0, bytesIn: 0 }, now,
    log(ev, data) { if (process.env.DIFF_LOG) console.error(JSON.stringify({ ev, ...data })); },
    onJoin(fn) { joins.add(fn); return () => joins.delete(fn); },
    onTick(fn) { ticks.add(fn); return () => ticks.delete(fn); },
    broadcast() {}, setLook() {},
    send(conn, obj) {
      if (!conn || conn.closed) return false;
      conn.inbox.push(obj);
      if (obj?.t === 'econ_state') conn.econ = obj;
      return true;
    },
    tick() { for (const fn of [...ticks]) fn(now()); },
    join(conn) { hub.conns.set(conn.id, conn); for (const fn of [...joins]) fn(conn); },
  };
  return hub;
}

let connSeq = 0;
function makeConn(hub, who, t) {
  const handlers = { message: new Set(), close: new Set() };
  const ws = {
    readyState: 1,
    send() {},
    on(ev, f) { (handlers[ev] ||= new Set()).add(f); },
    off(ev, f) { handlers[ev]?.delete(f); },
    once(ev, f) { const w = (...a) => { ws.off(ev, w); f(...a); }; ws.on(ev, w); },
  };
  const conn = {
    id: `diff${++connSeq}`, ws, who, inbox: [], econ: null,
    account: isAccount(who) ? { pid: pidOf(who), displayName: `Player ${who}` } : null, name: `Player ${who}`,
    meta: {}, phase: 'live', ready: true, closing: false, closed: false, entry: null, level: 1, mv: {},
    pos: { x: 0, y: 0, z: 0 }, buckets: makeBuckets(t), lastMsgAt: 0, bytesIn: 0, known: new Set(), // the hub's real limits
  };
  conn.onMsg = () => {}; // the hub's own handler: frames neither YEAR nor ECON took
  ws.on('message', conn.onMsg);
  conn.deliver = (obj) => { const data = Buffer.from(JSON.stringify(obj)); for (const f of [...handlers.message]) f(data, false); };
  conn.close = () => {
    if (conn.closed) return;
    conn.closed = true; ws.readyState = 3;
    for (const f of [...handlers.close]) f();
    hub.conns.delete(conn.id);
  };
  return conn;
}

/** A chat store for ECON's start-up reconcile: accounts live or deleted (the account deletion evidence). */
function makeChat() {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE accounts (pid TEXT PRIMARY KEY, deleted INTEGER)');
  return {
    db,
    add(pid) { db.prepare('INSERT OR IGNORE INTO accounts (pid, deleted) VALUES (?, NULL)').run(pid); },
    remove(pid) { db.prepare('UPDATE accounts SET deleted = 1 WHERE pid = ?').run(pid); },
    accountStatus(pid) { const r = db.prepare('SELECT deleted FROM accounts WHERE pid = ?').get(pid); return !r ? 'missing' : r.deleted ? 'deleted' : 'live'; },
    deletedPids() { return []; },
    // The market's block and ban checks (no blocks, no bans).
    activeSanction() { return null; },
    q: { blockHas: { get: () => undefined }, blockList: { all: () => [] } },
    close() { db.close(); },
  };
}

const drain = () => new Promise((r) => setImmediate(r));
const FRAME_PAGES = 2;
const pagesPrice = (n) => PAGE_PRICES.slice(1, Math.max(1, n)).reduce((a, b) => a + b, 0);
const rowKey = (h, kind, item, qty, silver, note) => `${h}|${kind}|${item ?? ''}|${qty}|${silver}|${note ?? ''}`;

// Rows that are grants or grant markers (compared exactly with the oracle); every other kind moves or converts value.
const GRANT_KINDS = new Set(['welcome', 'starter', 'course_reward', 'session_chest', 'lesson_books', 'pass_refund', 'task_reward', 'admin', 'page_refund']);

/** A history's steps (a FIXED entry is a bare step list; a generated one is { cap, steps }). */
const asHistory = (h) => (Array.isArray(h) ? { cap: '1', steps: h } : h);

/**
 * Run one history down one path variant. -> { pre, post, problems, stats, year }: the comparable state after the
 * history (pre) and after the final settle (post), every oracle, task, report or invariant problem found, and YEAR's
 * facts.
 */
export async function runHistory(history, v) {
  const { cap, steps } = asHistory(history);
  let clock = T0;
  let highClock = T0, stalled = 0; // the clock's high-water mark; steps run behind it (see STALL_STEPS)
  const now = () => clock;
  const hub = makeHub(now);
  const chat = makeChat();
  let rollRng = mulberry32(1);
  const rng = (n) => Math.floor(rollRng() * n);
  const year = attachYear(hub, { YEAR_ENABLED: '1', NO_DAILY_CAP: cap, ADVISOR_ENABLED: '1' }, {
    force: true, dbFile: ':memory:', campus, now, classDurationMs: 0, classCooldownMs: 0,
    classGames: true, lessonRegistry: LESSONS, minSubmitGapMs: 0,
  });
  hub.year = year;
  // ECON's canStart, as YEAR's year_class_start asks it.
  let gateHooks = null;
  const realHooks = year.econHooks.bind(year);
  year.econHooks = (g, o) => { gateHooks = g; return realHooks(g, o); };
  const ys = year.store, db = ys.db;
  // Read faults. Every statement prepared from now on (ECON's, at each attach) checks them at each read: a
  // read of `readFault`'s table (econ_meta, sqlite_master) fails with SQLITE_BUSY at every attach step (J3: a hold),
  // and the join step's revision read fails while `joinReadFault` is set (K3). The harness reads with rawPrepare.
  const rawPrepare = db.prepare.bind(db);
  let readFault = null, joinReadFault = false;
  // A one-shot read fault at the k-th of ECON's reads during a join attempt (any read: the
  // identity before it, each read inside its transaction, the push after its commit); where it fell is recorded.
  let joinNth = null;
  const busy = (what) => Object.assign(new Error(`injected read fault: ${what}`), { code: 'SQLITE_BUSY' });
  db.prepare = (sql) => {
    const stmt = rawPrepare(sql);
    const joinRev = sql === JOIN_REV_SQL;
    for (const m of ['get', 'all', 'iterate']) {
      const real = stmt[m].bind(stmt);
      stmt[m] = (...a) => {
        if (readFault && sql.includes(readFault)) throw busy(readFault);
        if (joinReadFault && joinRev) throw busy('the join\'s revision read');
        if (joinNth && !joinNth.hit && ++joinNth.n === joinNth.k) {
          // (whether the socket had joined already when the read failed: a read after its join committed)
          joinNth.hit = { inTx: db.isTransaction, sql, after: !!(joinNth.conn && econ?._internals.joinedOf(joinNth.conn) != null) };
          throw busy(`the join's read #${joinNth.k}`);
        }
        return real(...a);
      };
    }
    return stmt;
  };
  const ids = {};
  const fresh = []; // the guests YEAR made on a sign-out, named F1, F2, ... in the order YEAR made them
  const conns = []; // every tab, in the order opened
  const listings = {};
  let econ = null, gateNow = 0;
  const problems = [];
  const stats = {};
  const stat = (k) => { stats[k] = (stats[k] || 0) + 1; };
  let reqSeq = 0;
  const nextReq = () => `rq${String(++reqSeq).padStart(8, '0')}`;
  let stepNo = -1;

  // ---- YEAR facts (YEAR's own tables) ----
  const holderRow = (h) => (h == null ? null : db.prepare('SELECT id, kind, department, merged_into FROM holders WHERE id = ?').get(h) || null);
  const isLive = (h) => { const r = holderRow(h); return !!r && r.merged_into == null; };
  const deptOf = (h) => { const d = holderRow(h)?.department ?? null; return validDepartmentId(d) ? d : null; };
  const doneSet = (h) => new Set(db.prepare('SELECT course_id AS c FROM course_completions WHERE holder = ?').all(h).map((r) => r.c));
  const sessionsOf = (h, c) => Number(db.prepare('SELECT COUNT(*) AS n FROM course_sessions WHERE holder = ? AND course_id = ?').get(h, c).n);
  const maxHolderId = () => Number(db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM holders').get().m);
  const allWho = () => [...WHO, ...fresh];
  const liveWho = () => allWho().filter((w) => isLive(ids[w]));

  // ---- the oracle: ECON's rules, from the history and YEAR's facts ----
  const M = new Map();
  const rec = (h) => {
    let r = M.get(h);
    if (!r) {
      r = { welcome: false, starter: false, courses: new Set(), value: false, enrol: [], grand: new Set(), tasks: [], seq: 0,
        own: new Map(), mergedDays: new Map(), lastTaskAt: null, pages: 1, carried: false, notes: new Set(), refunds: new Set(),
        silver: 0, passes: {}, progress: new Map() };
      M.set(h, r);
    }
    return r;
  };
  const expected = [];
  const expect = (h, kind, item, qty, silver, note) => expected.push(rowKey(h, kind, item, qty, silver, note));
  let launched = false, launchMax = 0, gateOnAt = false, progressLaunched = false;
  const launchStarter = new Set();
  const pendingQ = []; // merges YEAR made while ECON was not attached: { g, a, at }
  const forgotten = new Set();
  let joined = new Map(); // tab id -> holder joined on it (reset at every attach)
  // Held windows (J1, J6): the fault armed now, the window open since the first hold after launch, the closed ones.
  let armed = null, heldOpen = null, heldBeforeLaunch = false;
  const windows = [];
  // YEAR's guest prune runs only after an attach's final commit. What YEAR had before each attach (its
  // stale guests: unseen past GUEST_TTL_MS, not merged; its highest holder id, for the launch snapshot) and, per step,
  // the guests a completed attach pruned (the shadow YEAR prunes them at the same steps).
  let attachPre = null;
  const prunes = [];
  const staleAtHold = new Set();

  /** A system grant's Wolf Bucks, clamped at MAX_SILVER (spec 6.2): -> what lands. */
  const grant = (h, amount) => {
    const r = rec(h);
    const s = Math.max(0, Math.min(amount, MAX_SILVER - r.silver));
    r.silver += s;
    if (s < amount) stat('grant clamped at MAX_SILVER');
    return s;
  };
  const eligible = (h) => launched && h <= launchMax;
  const sortedEnrol = (r) => [...r.enrol].sort((x, y) => x.at - y.at || (x.c < y.c ? -1 : x.c > y.c ? 1 : 0));
  const debt = (h) => {
    const r = rec(h), done = doneSet(h);
    return r.enrol.some((e) => done.has(e.c)) || (launchStarter.has(h) && !r.starter) || (eligible(h) && !r.welcome);
  };
  const ownSettle = (h, done = doneSet(h)) => {
    const r = rec(h);
    r.enrol = r.enrol.filter((e) => !done.has(e.c));
    if (launchStarter.has(h) && !r.starter) { r.starter = true; r.value = true; expect(h, 'starter', 'chest.book', STARTER_GRANT.chests, grant(h, STARTER_GRANT.silver), null); }
    if (eligible(h) && !r.welcome) { r.welcome = true; r.value = true; expect(h, 'welcome', null, 0, grant(h, WELCOME_SILVER), null); }
  };
  const refill = (h) => {
    if (!isLive(h) || !deptOf(h)) return;
    const r = rec(h);
    const deptIds = [];
    for (const e of sortedEnrol(r)) { const c = courseById(e.c); if (c && TASK_POOLS[c.deptId] && !deptIds.includes(c.deptId)) deptIds.push(c.deptId); }
    if (!deptIds.length || r.tasks.length >= OPEN_TASKS) return;
    const drawn = drawTasks(h, r.seq, deptIds, r.tasks, OPEN_TASKS - r.tasks.length);
    for (const n of drawn) r.tasks.push(n);
    if (drawn.length) r.seq = drawn[drawn.length - 1].seq;
  };
  const join = (h) => { if (!isLive(h)) return; ownSettle(h); refill(h); };
  const frameSettle = (h) => { if (isLive(h) && debt(h)) { ownSettle(h); refill(h); } };
  const entered = (tab, h) => { if (joined.get(tab.id) === h) frameSettle(h); else { join(h); joined.set(tab.id, h); } };
  const enrolRule = (h, c, gf) => {
    const course = courseById(c), r = rec(h), done = doneSet(h);
    if (!gf && !deptOf(h)) return 'needs_major';
    if (done.has(c)) return 'course_already_completed';
    if (course.prereq && !done.has(course.prereq)) return 'prereq_required';
    if (r.enrol.some((e) => e.c !== c && courseById(e.c)?.deptId === course.deptId)) return 'dept_enrolled';
    if (!gf && r.enrol.filter((e) => !r.grand.has(e.c)).length >= MAX_ENROLLED) return 'load_full';
    return null;
  };
  /** An econ_enrol after the lock: -> the answer ('ok' or the refusal), the model updated. */
  const enrolWant = (h, c) => {
    const R = rec(h);
    if (R.enrol.some((e) => e.c === c)) return 'ok';
    const rule = enrolRule(h, c, R.grand.has(c));
    if (rule) return rule;
    R.enrol.push({ c, at: clock });
    refill(h);
    return 'ok';
  };
  /** econ_page_buy after the lock (page 2 only, spec cut one): -> the answer, the model updated. */
  const pageWant = (h) => {
    const R = rec(h);
    if (R.pages >= FRAME_PAGES) return 'page_max';
    const price = PAGE_PRICES[R.pages];
    if (R.silver < price) return 'not_enough_silver';
    R.silver -= price;
    R.pages += 1;
    return 'ok';
  };
  /**
   * Books read per course, the oracle's own: the courses a book of department `d` can be read for (a
   * declared holder's enrolled ones, an undeclared holder's unlocked ones; neither finished nor locked by a prerequisite),
   * most books first, then the lower tier, then the course id.
   */
  const bookTargetsOf = (h, d) => {
    const R = rec(h), done = doneSet(h), declared = !!deptOf(h), enrolled = new Set(R.enrol.map((e) => e.c));
    return coursesForDepartment(d, YEAR_CATALOG)
      .filter((c) => !done.has(c.id) && (!c.prereq || done.has(c.prereq)) && (!declared || enrolled.has(c.id)))
      .map((c) => ({ c: c.id, tier: Number(c.tier) || 0, books: Math.min(BOOKS_PER_COURSE, R.progress.get(c.id) || 0) }))
      .sort((x, y) => y.books - x.books || x.tier - y.tier || (x.c < y.c ? -1 : x.c > y.c ? 1 : 0));
  };
  /** Where the launch pass puts a department's class passes: a declared holder's first enrolled unlocked course of it,
   * an undeclared holder's next course of it (YEAR's pick), unlocked; else none. */
  const passTargetOf = (h, d, done) => {
    const unlocked = (c) => c && !done.has(c.id) && (!c.prereq || done.has(c.prereq));
    if (deptOf(h)) {
      for (const e of sortedEnrol(rec(h))) { const c = courseById(e.c, YEAR_CATALOG); if (c && c.deptId === d && unlocked(c)) return c.id; }
      return null;
    }
    const next = selectNextDepartmentCourse(coursesForDepartment(d, YEAR_CATALOG), done, (cid) => sessionsOf(h, cid), null);
    return unlocked(next) ? next.id : null;
  };
  /** The courses YEAR's book rule completes now (books read, the prerequisite finished), sorted. */
  const dueCourses = (h) => dueFrom(h, doneSet(h));
  const dueFrom = (h, base) => {
    const d = new Set(base), out = [];
    for (let more = true; more;) {
      more = false;
      for (const [c, b] of rec(h).progress) {
        const course = courseById(c);
        if (!course || d.has(c) || b < BOOKS_PER_COURSE || (course.prereq && !d.has(course.prereq))) continue;
        d.add(c); out.push(c); more = true;
      }
    }
    return out.sort();
  };
  /** The book rule is YEAR's completion rule now (ECON attached without the dormant gate). */
  const booksRule = () => !!(econ && !gateNow);
  /** YEAR's completions since `before` (its facts), checked against the book rule's prediction when it is in force. */
  const newDone = (label, h, before, predicted = null) => {
    const got = [...doneSet(h)].filter((c) => !before.has(c)).sort();
    if (predicted && got.join(',') !== predicted.join(',')) problems.push(`${label}: YEAR completed [${got}], the book rule says [${predicted}]`);
    return got;
  };
  /** Reading a book of `kind` after the lock: -> 'ok' or the refusal, the model updated (without the gate: a book for a course). */
  const readWant = (h, kind) => {
    const R = rec(h), d = itemById(kind)?.deptId;
    if (!gateNow && courseOfBook(kind)) {
      // A course Skill Book counts for its own course only, when that course is one a book of its department can be
      // read for now; otherwise not_readable.
      const t = bookTargetsOf(h, d).find((x) => x.c === courseOfBook(kind));
      if (!t) return 'not_readable';
      if (t.books >= BOOKS_PER_COURSE) return 'course_full';
      R.progress.set(t.c, t.books + 1);
      return 'ok';
    }
    if (!gateNow) {
      const targets = bookTargetsOf(h, d);
      if (!targets.length) return 'no_course';
      const t = targets.find((x) => x.books < BOOKS_PER_COURSE);
      if (!t) return 'course_full';
      R.progress.set(t.c, t.books + 1);
      return 'ok';
    }
    const hit = sortedEnrol(R).find((e) => courseById(e.c)?.deptId === d);
    if (!hit) return 'not_enrolled';
    if (R.grand.has(hit.c)) return 'grandfathered';
    const c = courseById(hit.c);
    const left = doneSet(h).has(c.id) ? 0 : Math.max(0, c.sessionsRequired - sessionsOf(h, c.id));
    if (left <= 0) return 'no_sessions_left';
    const held = R.passes[d] || 0;
    if (held >= left || held >= PASS_CAP) return 'enough_passes';
    R.passes[d] = held + 1;
    return 'ok';
  };
  /** The book gate's verdict on a class start (spec D4), the oracle's own: -> { ok, free, code }. */
  const verdict = (h, c) => {
    if (!gateOn()) return { ok: true, free: true };
    const R = rec(h), row = R.enrol.find((e) => e.c === c.id);
    if (row && R.grand.has(c.id)) return { ok: true, free: true };
    if (OWNER_ANSWERS.tier1FreeBeforeDeclare && !holderRow(h)?.department && c.tier === 1) return { ok: true, free: true };
    if (!row) return { ok: false, code: 'not_enrolled' };
    if ((R.passes[c.deptId] || 0) < 1) return { ok: false, code: 'needs_pass' };
    return { ok: true, free: false };
  };
  const completion = (h, c) => {
    const r = rec(h), done = doneSet(h);
    r.enrol = r.enrol.filter((e) => e.c !== c && !done.has(e.c));
    if (!r.courses.has(c)) { r.courses.add(c); r.value = true; expect(h, 'course_reward', 'box.wear', COURSE_REWARD.boxes, grant(h, COURSE_REWARD.silver), c); }
  };
  const claimsOn = (h, day) => (rec(h).own.get(day) || 0) + (rec(h).mergedDays.get(day) || 0);
  const allowed = (h) => {
    const done = doneSet(h), out = new Set();
    for (const e of rec(h).enrol) if (!done.has(e.c)) out.add(courseById(e.c)?.deptId);
    return out;
  };
  /** A claim that pays (spec D1, D2): the chest, the day's bonus (clamped), the pacing, the refill. */
  const payClaim = (h, t) => {
    const day = renoDayKey(clock);
    const bonus = claimsOn(h, day) < TASK_BONUS_PER_DAY;
    const R = rec(h);
    R.own.set(day, (R.own.get(day) || 0) + 1);
    R.tasksDone = (R.tasksDone || 0) + 1; // the holder's own claims (a merge does not carry them)
    R.lastTaskAt = clock;
    R.tasks = R.tasks.filter((x) => x.seq !== t.seq);
    R.value = true;
    expect(h, 'task_reward', 'chest.book', TASK_REWARD.chests, bonus ? grant(h, TASK_REWARD.silver) : 0, bonus ? `${day}#${t.seq} e:t:${h}:${t.seq}` : `${day}#${t.seq}`);
    refill(h);
    return bonus;
  };
  /**
   * Books read per course on a merge, the oracle's own: the guest's books add to the account's per course,
   * capped at BOOKS_PER_COURSE; a course the guest passed counts in full (live: YEAR's completion rows of the guest; a
   * replay: the account's completion at the merge's own time, or all the books read); the guest's partial reads for a
   * course the account passed go. -> the courses the guest had passed
   */
  const mergeBooks = (g, a, t, guestDone, aDone, replay) => {
    const G = rec(g), A = rec(a);
    const passed = new Set(guestDone);
    for (const [c, b] of G.progress) if (b >= BOOKS_PER_COURSE) passed.add(c);
    if (replay) {
      for (const c of aDone) if (Number(db.prepare('SELECT at FROM course_completions WHERE holder = ? AND course_id = ?').get(a, c)?.at) === t) passed.add(c);
    }
    const rows = new Map(G.progress);
    for (const c of passed) if (courseById(c)) rows.set(c, BOOKS_PER_COURSE);
    for (const [c, gb] of rows) {
      if (!courseById(c) || (aDone.has(c) && !passed.has(c)) || !(gb > 0)) continue;
      const ab = A.progress.get(c) || 0, nb = Math.min(BOOKS_PER_COURSE, ab + gb);
      if (nb > ab) A.progress.set(c, nb);
    }
    G.progress = new Map();
    return passed;
  };
  /**
   * mergeStepBody: the guest's own settle, the account's own, the merge body, the account's own again, a refill. `live`
   * (a merge in YEAR's transaction): { aDone0: the account's completions before it, aNew: the ones YEAR wrote in it }.
   */
  const mergeModel = (g, a, t, guestDone, live = null) => {
    if (forgotten.has(g) || forgotten.has(a)) return;
    const G = rec(g), A = rec(a);
    ownSettle(g, guestDone);
    ownSettle(a);
    G.tasks = [];
    for (const c of G.grand) A.grand.add(c);
    G.grand.clear();
    for (const [day, n] of G.own) A.mergedDays.set(day, (A.mergedDays.get(day) || 0) + Math.min(n, TASK_BONUS_PER_DAY));
    if (G.lastTaskAt != null && (A.lastTaskAt == null || G.lastTaskAt > A.lastTaskAt)) A.lastTaskAt = G.lastTaskAt;
    if (G.welcome && !A.welcome && !eligible(a)) { A.welcome = true; expect(a, 'welcome', null, 0, 0, 'merged guest'); }
    // The books move on every merge, then YEAR's completion check runs inside the merge (live) before the enrolments
    // move. A completion the guest had passed is the guest's (unpaid; its reward travels with the carry below); one the
    // two holders' books reach together is new and paid once; one by the sessions rule (the gate) stays unpaid.
    const books0 = new Map(A.progress);
    const aDone = live ? new Set([...live.aDone0, ...(booksRule() ? [] : live.aNew)]) : doneSet(a);
    const passed = mergeBooks(g, a, t, guestDone, aDone, !live);
    if (live) {
      if (booksRule()) {
        const want = dueFrom(a, live.aDone0);
        if (want.join(',') !== [...live.aNew].sort().join(',')) problems.push(`step ${stepNo} merge: YEAR completed [${[...live.aNew].sort()}] on the account, the book rule says [${want}]`);
      }
      for (const c of [...live.aNew].sort()) {
        if (passed.has(c) || !booksRule() || (A.progress.get(c) || 0) < BOOKS_PER_COURSE) continue;
        A.enrol = A.enrol.filter((e) => e.c !== c);
        if (!A.courses.has(c)) { A.courses.add(c); A.value = true; expect(a, 'course_reward', 'box.wear', COURSE_REWARD.boxes, grant(a, COURSE_REWARD.silver), c); }
        stat('merge completed a course on summed books');
      }
    }
    for (const e of sortedEnrol(G)) {
      if (A.enrol.some((x) => x.c === e.c)) continue;
      if (enrolRule(a, e.c, A.grand.has(e.c))) continue;
      A.enrol.push({ c: e.c, at: t });
    }
    G.enrol = [];
    if (G.value || G.pages > 1) {
      const first = !A.carried;
      // Pages first (spec 6.1): the larger bag, and the first carrying guest's pages refunded (clamped at MAX_SILVER).
      if (G.pages > 1) {
        const ap = A.pages, gp = G.pages;
        if (gp > ap) A.pages = gp;
        const both = Math.min(ap, gp), owed = first ? pagesPrice(both) : 0, note = `guest ${g} pages ${both}`;
        if (owed > 0 && !A.refunds.has(note)) {
          A.refunds.add(note);
          const arrive = Math.max(0, Math.min(owed, MAX_SILVER - A.silver));
          if (arrive > 0) { A.silver += arrive; expect(a, 'page_refund', null, 0, arrive, note); }
          if (arrive < owed) stat('page refund clamped at MAX_SILVER');
        }
        G.pages = 1;
      }
      if (first) {
        A.carried = true;
        A.value = true;
        if (G.starter && !A.starter) { A.starter = true; expect(a, 'starter', null, 0, 0, 'merged guest'); }
        for (const c of [...G.courses].sort()) if (!A.courses.has(c)) { A.courses.add(c); expect(a, 'course_reward', null, 0, 0, c); }
        // Wolf Bucks capped at MERGE_SILVER_CAP and MAX_SILVER; passes add up per department to PASS_CAP (the rest
        // comes back as bound books, which the model does not count).
        const arrive = Math.max(0, Math.min(G.silver, MERGE_SILVER_CAP, MAX_SILVER - A.silver));
        if (arrive < Math.min(G.silver, MERGE_SILVER_CAP)) stat('merge Wolf Bucks clamped at MAX_SILVER');
        A.silver += arrive;
        for (const [d, n] of Object.entries(G.passes)) {
          const have = A.passes[d] || 0, add = Math.max(0, Math.min(n, PASS_CAP - have));
          if (add > 0) A.passes[d] = have + add;
        }
      }
      G.silver = 0;
      G.passes = {};
    }
    ownSettle(a);
    refill(a);
  };
  const forgetModel = (h) => {
    forgotten.add(h);
    for (const w of Object.keys(listings)) if (ids[w] === h) delete listings[w];
    for (let i = expected.length - 1; i >= 0; i--) if (expected[i].startsWith(`${h}|`)) expected.splice(i, 1);
    M.delete(h);
  };
  const gateOn = () => !!(econ && gateNow && gateOnAt);

  // ---- tabs and frames ----
  // A tab of w: open, and YEAR binds it to w's holder now (a tab that signed out or switched belongs to its new holder).
  const tabsOf = (w) => conns.filter((c) => !c.closed && c.who === w && ids[w] != null && year.holderIdOf(c) === ids[w]);
  const tabOf = (w) => tabsOf(w)[0] || null;
  // A mirror of YEAR's per-socket action bucket (year/index.js: 2/s, burst 8): a class start through the socket is
  // taken only when YEAR would admit all its frames; otherwise the step uses YEAR's store directly (the same session).
  const yearHas = (c, n) => { const b = c.yearAct; return Math.min(b.burst, b.tokens + (Math.max(0, clock - b.t) / 1000) * b.rate) >= n; };
  const yearSend = (c, msg) => { c.yearAct.take(clock); c.deliver(msg); };
  /** A new socket for w (the hub's join; YEAR's binding comes with its first year frame). */
  const newConn = (w) => {
    const c = makeConn(hub, w, clock);
    c.yearAct = new Bucket(2, 8, clock);
    conns.push(c);
    hub.join(c);
    return c;
  };
  const openTab = async (w, { second = false } = {}) => {
    const h = ids[w];
    if (!isLive(h)) return null;
    const have = tabsOf(w);
    if (have.length >= (second ? 2 : 1)) return have[second ? 1 : 0];
    if (!WHO.includes(w)) return have[0] || null; // a guest YEAR made at a sign-out: the harness does not hold its token
    const c = newConn(w);
    // YEAR's binding is a holder change ECON joins on (onHolderChange).
    if (econ) entered(c, h);
    c.deliver(isAccount(w) ? { t: 'year_hello' } : { t: 'year_hello', token: tokenOf(w) });
    if (year.holderIdOf(c) !== h) problems.push(`step ${stepNo}: a new tab of ${w} is not bound to it`);
    await drain();
    return c;
  };
  const closeConn = async (c) => { if (c && !c.closed) { c.close(); joined.delete(c.id); await drain(); } };
  const closeTab = async (w) => closeConn(tabOf(w));
  const closeAll = async (w, keep = null) => { for (const c of tabsOf(w)) if (c !== keep) await closeConn(c); };
  /** Send an econ frame on w's tab; -> its econ_result (null for econ_hello). The model's lock runs first (entered). */
  const frame = async (w, msg, { model = true, probe = false, tab = null } = {}) => {
    const c = tab || tabOf(w), h = ids[w];
    if (!c || !econ || !isLive(h)) return null;
    const out = msg.t === 'econ_hello' ? msg : { ...msg, req: msg.req || nextReq() };
    const n0 = c.inbox.length;
    if (model) { if (msg.t === 'econ_hello') { join(h); joined.set(c.id, h); } else entered(c, h); }
    c.deliver(out);
    await drain();
    if (msg.t === 'econ_hello') return null;
    const r = c.inbox.slice(n0).find((m) => m.t === 'econ_result' && m.req === out.req) || null;
    if (process.env.DIFF_LOG) console.error(JSON.stringify({ frame: out, who: w, result: r }));
    if (r && r.code === 'rate' && !probe) problems.push(`step ${stepNo}: a frame was rate limited (${msg.t})`);
    return r;
  };
  const resultOf = (c, n0, req) => c.inbox.slice(n0).find((m) => m.t === 'econ_result' && m.req === req) || null;
  const resend = async (w, msg, r0) => {
    // withRequest: the same request again answers from the stored result and changes nothing.
    const h = ids[w];
    const before = JSON.stringify(econ.store.stateOf(h));
    const r1 = await frame(w, msg, { model: false });
    if (JSON.stringify(econ.store.stateOf(h)) !== before) problems.push(`step ${stepNo}: a resent ${msg.t} changed the holder's state`);
    if (!!r0?.ok !== !!r1?.ok) problems.push(`step ${stepNo}: a resent ${msg.t} answered ${JSON.stringify(r1)} after ${JSON.stringify(r0)}`);
    stat('resend');
  };
  /**
   * A frame on a socket in the middle of a sign-in, sign-out or switch (its sign-in changed, YEAR has not applied it):
   * refused `retired`, and the holder YEAR still binds it to is untouched (index.js holderOf).
   */
  const midFrame = async (c, label) => {
    if (!econ) return;
    const bound = year.holderIdOf(c);
    const before = bound != null ? JSON.stringify(econ.store.stateOf(bound)) : null;
    const req = nextReq(), n0 = c.inbox.length;
    c.deliver({ t: 'econ_page_buy', req });
    await drain();
    const r = resultOf(c, n0, req);
    if (!r || r.ok || r.code !== 'retired') problems.push(`step ${stepNo}: a frame in the middle of a ${label} answered ${JSON.stringify(r)}, not retired`);
    if (bound != null && JSON.stringify(econ.store.stateOf(bound)) !== before) problems.push(`step ${stepNo}: a frame in the middle of a ${label} changed holder ${bound}`);
    stat(`${label}: frame in the middle`);
  };
  /** Whether the model's refill would draw a task for h now (the join's one task write when nothing is owed). */
  const wouldDraw = (h) => {
    if (!isLive(h) || !deptOf(h)) return false;
    const r = rec(h), deptIds = [];
    for (const e of sortedEnrol(r)) { const c = courseById(e.c); if (c && TASK_POOLS[c.deptId] && !deptIds.includes(c.deptId)) deptIds.push(c.deptId); }
    if (!deptIds.length || r.tasks.length >= OPEN_TASKS) return false;
    return drawTasks(h, r.seq, deptIds, r.tasks, OPEN_TASKS - r.tasks.length).length > 0;
  };
  /** What a failed join must leave as it was: the holder's ECON value, ledger, enrolments and tasks (not arrivals). */
  const holderRows = (h) => JSON.stringify([
    econ.store.stateOf(h),
    rawPrepare('SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ?').get(h).n,
    rawPrepare('SELECT course_id FROM econ_enrol WHERE holder = ? ORDER BY course_id').all(h),
    rawPrepare('SELECT seq, dept_id, place FROM econ_tasks WHERE holder = ? ORDER BY seq').all(h),
  ], (k, x) => (typeof x === 'bigint' ? Number(x) : x));
  const JOIN_TRIGGERS = [['diff_jf_ledger', 'INSERT ON econ_ledger'], ['diff_jf_tasks', 'INSERT ON econ_tasks'], ['diff_jf_enrol', 'DELETE ON econ_enrol'],
    ['diff_jf_wallet', 'INSERT ON econ_wallet WHEN NOT EXISTS (SELECT 1 FROM econ_wallet w WHERE w.holder = NEW.holder)']];
  // (the one ECON read the model makes: whether the holder has a wallet row yet, which says whether the join inserts one)
  const walletMissing = (h) => !rawPrepare('SELECT 1 FROM econ_wallet WHERE holder = ?').get(h);
  /**
   * A join that fails at one of its entries, then the fault goes and the socket joins.
   * - entry 'bind': a new tab of the holder (its YEAR binding is the identity change ECON joins on); then its first
   *   frame (`then: 'frame'`) or its first econ_hello, with the fault still there.
   * - entry 'hello': a repeat econ_hello on a tab that has joined.
   * - entry 'switch': an account switch on one socket, applied by its year_hello or by YEAR's tick.
   * The fault is a read fault (the join's revision read: every join fails) or write faults on the join's writes (the
   * ledger, the tasks, an enrolment removed, a new wallet row: the model says whether this join writes, so whether it
   * fails).
   * While it fails: no econ_state for that socket (its walk to Joe's counter, ticks running, included), an
   * econ_page_buy answers `retired`, and the holder's rows do not change. Then the fault goes and econ_hello joins: the state is shown.
   */
  // ---- The market's verdicts from the model and YEAR's facts, never from ECON's answers ----
  const yearHolder = (h) => rawPrepare('SELECT kind, total_xp, created, merged_into FROM holders WHERE id = ?').get(h) || null;
  /** Who may trade at all: a signed-in account at the market's level. */
  const traderWhy = (h) => {
    const y = yearHolder(h);
    if (!y || y.kind !== 'account') return 'signed_in_only';
    if (levelOfXp(Number(y.total_xp || 0)).level < MARKET.minLevel) return 'level_required';
    return null;
  };
  /** econ_mkt_list of qty at unit by h: null (it lists) or the refusal code. */
  const listWhy = (h, qty, unit) => {
    const no = traderWhy(h);
    if (no) return no;
    if (!(clock - Number(yearHolder(h).created) >= MARKET.accountAgeMs)) return 'account_too_new';
    if ((rec(h).tasksDone || 0) < MARKET.minOwnTasks) return 'tasks_required';
    if (rec(h).silver < percentOf(qty, unit, MARKET.feePercent)) return 'not_enough_silver';
    return null;
  };
  /** econ_mkt_buy of bq from the model's listing L of seller sh by bh: null (it buys) or the refusal code. */
  const buyWhy = (bh, sh, L, bq) => {
    const no = traderWhy(bh);
    if (no) return no;
    if (L.expired || clock >= L.expires || !isLive(sh)) return 'listing_gone';
    if (sh === bh) return 'self_buy';
    if (bq > L.left) return 'listing_gone';
    if (rec(bh).silver < bq * L.unit) return 'not_enough_silver';
    if (rec(sh).silver + bq * L.unit - percentOf(bq, L.unit, MARKET.taxPercent) > MAX_SILVER) return 'silver_cap';
    return null;
  };
  const joinFault = async (s, i) => {
    const w = s.who;
    if (!econ || !isLive(ids[w]) || !WHO.includes(w)) return;
    let target = w;
    if (s.entry === 'switch') {
      target = ACCOUNTS.find((x) => x !== w);
      if (!isAccount(w) || !isLive(ids[target])) return;
    }
    const h = ids[target];
    // The holder's other tabs close first, or (`others`) stay open and joined while it runs.
    if (!s.others) await closeAll(target);
    else stat('join fault with other tabs open');
    let c = null;
    if (s.entry !== 'bind') {
      c = await openTab(w);
      if (!c) return;
      await frame(w, { t: 'econ_hello' }, { tab: c });
    }
    const fails = s.kind === 'read' || debt(h) || wouldDraw(h) || walletMissing(h);
    const before = holderRows(h);
    if (s.kind === 'read') joinReadFault = true;
    else if (s.kind === 'nth') joinNth = { k: s.nth, n: 0, hit: null, conn: c };
    else for (const [name, on] of JOIN_TRIGGERS) db.exec(`CREATE TEMP TRIGGER ${name} BEFORE ${on} BEGIN SELECT RAISE(ABORT, 'join write fault'); END;`);
    const label = `join fault (${s.entry}${s.tick ? ' by tick' : ''}, ${s.kind})`;
    const locked0 = econ.stats.locked;
    try {
      let n0 = c ? c.inbox.length : 0;
      if (s.entry === 'bind') {
        c = newConn(w);
        if (joinNth) joinNth.conn = c;
        n0 = c.inbox.length;
        c.deliver(isAccount(w) ? { t: 'year_hello' } : { t: 'year_hello', token: tokenOf(w) });
      } else if (s.entry === 'hello') {
        c.deliver({ t: 'econ_hello' });
      } else {
        c.account = { pid: pidOf(target), displayName: `Player ${target}` };
        if (s.tick) { clock += 1000; hub.tick(); } else c.deliver({ t: 'year_hello' });
        c.who = target;
      }
      await drain();
      if (year.holderIdOf(c) !== h) problems.push(`step ${i} ${label}: the socket is bound to ${year.holderIdOf(c)}, not ${target}`);
      if (s.kind === 'nth') {
        // Wherever the one read failed, a join attempt it broke leaves the socket unjoined with nothing
        // written and nothing sent (a later attempt in the same step, YEAR's next holder notice, may join it: then its
        // rows are a whole join's, which the model checks); a read after a join committed (the push) never reports
        // that join as failed.
        const hit = joinNth.hit;
        joinNth = null;
        const now = econ._internals.joinedOf(c) === h;
        if (now) {
          join(h); joined.set(c.id, h);
          stat(!hit ? 'join fault: no read left to fail, joined' : hit.after ? 'join fault: a read after the commit, joined' : 'join fault: a broken attempt, a later one joined');
          return;
        }
        if (hit?.after) problems.push(`step ${i} ${label}: a read that failed after the join committed (${hit.sql.slice(0, 80)}) left the socket unjoined`);
        if (!hit) problems.push(`step ${i} ${label}: no read failed, and the socket did not join`);
        joined.delete(c.id);
        stat(hit.inTx ? 'join fault: a read inside the transaction, not joined' : 'join fault: a read before the transaction, not joined');
        if (holderRows(h) !== before) problems.push(`step ${i} ${label}: the failed join changed ${target}'s ECON rows`);
        walkTo(target, OWNER_ANSWERS.marketPlace, c); await drain();
        if (c.inbox.slice(n0).some((m) => m.t === 'econ_state')) problems.push(`step ${i} ${label}: the socket was sent econ_state before a join succeeded`);
        if (econ._internals.joinedOf(c) != null) problems.push(`step ${i} ${label}: the socket joined without a frame`);
        stat(label);
        return;
      }
      if ((econ.stats.locked > locked0) !== fails) problems.push(`step ${i} ${label}: the model says the join ${fails ? 'fails' : 'succeeds'}, ECON's join ${econ.stats.locked > locked0 ? 'failed' : 'succeeded'}`);
      if (!fails) {
        // This join writes nothing the fault blocks: it succeeds.
        join(h); joined.set(c.id, h);
        stat('join fault not hit (nothing to write)');
        return;
      }
      joined.delete(c.id);
      if (s.entry === 'bind' && s.then === 'hello') { c.deliver({ t: 'econ_hello' }); await drain(); stat('join fault: first hello'); }
      const req = nextReq(), n1 = c.inbox.length;
      c.deliver({ t: 'econ_page_buy', req });
      await drain();
      const r = resultOf(c, n1, req);
      if (r?.code !== 'retired') problems.push(`step ${i} ${label}: econ_page_buy after the failed join answered ${JSON.stringify(r)}, not retired`);
      // The socket walks to Joe's counter, YEAR's and ECON's ticks running (the Joe push).
      walkTo(target, OWNER_ANSWERS.marketPlace, c); await drain();
      if (c.inbox.slice(n0).some((m) => m.t === 'econ_state')) problems.push(`step ${i} ${label}: the socket was sent econ_state before a join succeeded`);
      if (holderRows(h) !== before) problems.push(`step ${i} ${label}: the failed join changed ${target}'s ECON rows`);
      stat(label);
    } finally {
      joinReadFault = false;
      joinNth = null;
      for (const [name] of JOIN_TRIGGERS) db.exec(`DROP TRIGGER IF EXISTS temp.${name}`);
    }
    // The fault went: econ_hello joins, and only now is the state shown.
    const n2 = c.inbox.length;
    join(h); joined.set(c.id, h);
    c.deliver({ t: 'econ_hello' });
    await drain();
    if (!c.inbox.slice(n2).some((m) => m.t === 'econ_state')) problems.push(`step ${i} join fault: econ_hello after the fault went sent no econ_state`);
  };
  /** Walk a tab to (x, z) on foot: a jump, then 10 m in 2 m steps, YEAR's and ECON's ticks running (400 ms each, or none). */
  const walkConn = (c, x, z, { time = true } = {}) => {
    const step = () => { if (time) clock += 400; hub.tick(); };
    c.pos = { x: x + 400, y: 0, z }; step();
    c.pos = { x: x - 10, y: 0, z }; step();
    for (let i = 1; i <= 5; i++) { c.pos = { x: x - 10 + i * 2, y: 0, z }; step(); }
  };
  const walkTo = (w, placeName, c = tabOf(w)) => {
    const pl = campus.placeByName.get(String(placeName).toLowerCase());
    if (!c || !pl) return false;
    walkConn(c, pl.x, pl.z);
    return true;
  };
  // Listing and buying happen on foot at the Market board (MARKET_PLACE); the counter stays at the Joe.
  const walkToMarket = (w, c = tabOf(w)) => {
    if (!c) return false;
    walkConn(c, MARKET_PLACE.x, MARKET_PLACE.z);
    return true;
  };
  // Which item a step acts on (the frame itself is the real path): read from ECON's state, since an admin grant (the
  // CLI, another process) pushes nothing to the tab.
  const itemsOf = (w) => (econ && isLive(ids[w]) ? econ.store.stateOf(ids[w]).items : []);
  const viewItem = (w, test) => itemsOf(w).find((i) => i.place === 'bag' && test(i));

  // ---- boots ----
  /**
   * ECON held (J1, J6): a fault must be behind it; after launch a new hold (index.js holdEcon: a boot, not a retry)
   * opens the window when it can write it (with econ_meta or sqlite_master unreadable it cannot, and the
   * window is not kept: best effort, spec 6.1).
   */
  const onHeld = (what, fresh = false) => {
    stat(what);
    if (!armed) problems.push(`step ${stepNo}: ECON was held with no fault armed (${hub.econHeld?.step}: ${hub.econHeld?.reason})`);
    if (!launched) { heldBeforeLaunch = true; stat('held before launch (no window)'); }
    if (readFault) stat(`held by a read fault on ${readFault}`);
    if (launched && readFault && fresh && !heldOpen) stat('held window not written (unreadable)');
    if (launched && !heldOpen && fresh && !readFault) {
      const first = [...pendingQ].sort((x, y) => x.at - y.at || x.g - y.g)[0];
      heldOpen = { at: clock, table: armed, merge: first || null };
      stat('held window opened');
    }
  };
  // ---- What an attach that does not complete leaves ----
  const econTables = () => rawPrepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'econ\\_%' ESCAPE '\\' ORDER BY name").all().map((r) => r.name);
  // Every ECON row, except the three keys a first attach writes when it creates ECON's empty tables (spec 6.1) and the
  // held window's own marks (J6; the model checks the windows themselves).
  const NOT_DUMPED = ['forget_open', 'schema_version', 'schema_id', 'econ_held_since', 'econ_held_windows'];
  const econDump = () => JSON.stringify(econTables().map((t) => [t, rawPrepare(`SELECT * FROM ${t}`).all()
    .filter((r) => !(t === 'econ_meta' && NOT_DUMPED.includes(r.k)))
    .map((r) => JSON.stringify(r, (k, x) => (typeof x === 'bigint' ? Number(x) : x)))]).filter(([, rows]) => rows.length));
  const listingRows = () => (econTables().includes('econ_listings') ? JSON.stringify(rawPrepare('SELECT * FROM econ_listings ORDER BY id').all()) : '[]');
  const econMsgs = () => conns.reduce((n, c) => n + c.inbox.filter((m) => typeof m?.t === 'string' && m.t.startsWith('econ_')).length, 0);
  /**
   * An attach (a boot or a held ECON's retry), checked: one that does not complete writes nothing durable (with no
   * merge to replay, ECON's rows are exactly as before; listings never change, K2: no expiry before an attach
   * completes) and sends nothing to any socket. -> api | null
   */
  const staleGuests = () => rawPrepare("SELECT id FROM holders WHERE kind = 'guest' AND merged_into IS NULL AND last_seen < ? ORDER BY id")
    .all(clock - GUEST_TTL_MS).map((r) => Number(r.id));
  const liveGuests = () => rawPrepare("SELECT id FROM holders WHERE kind = 'guest' AND merged_into IS NULL ORDER BY id").all().map((r) => Number(r.id));
  const yearHolders = () => JSON.stringify(rawPrepare('SELECT * FROM holders ORDER BY id').all(), (k, x) => (typeof x === 'bigint' ? Number(x) : x));
  const attachChecked = (run, label) => {
    const replays = launched && pendingQ.length > 0;
    const d0 = econDump(), l0 = listingRows(), m0 = econMsgs();
    // YEAR's rows before the attach, and the guests a completed attach must prune (no other).
    const y0 = yearHolders(), stale = staleGuests(), guests0 = liveGuests(), max0 = maxHolderId();
    const done0 = new Map(rawPrepare('SELECT id FROM holders WHERE merged_into IS NULL').all().map((r) => [Number(r.id), doneSet(Number(r.id))]));
    const api = run();
    attachPre = api ? { stale, guests0, max0, done0 } : null;
    if (!api) {
      // Nothing of YEAR's changes either: no guest is pruned (no forgetInTx) by an attach that did not complete.
      if (yearHolders() !== y0) problems.push(`step ${stepNo}: a ${label} that did not complete changed YEAR's holders (L1: a prune before the final commit)`);
      if (stale.length) { stat('held attach kept a stale guest'); for (const g of stale) staleAtHold.add(g); }
      const d1 = econDump();
      if (!replays && d1 !== d0) {
        const a = new Map(JSON.parse(d0)), b = new Map(JSON.parse(d1));
        const t = [...new Set([...a.keys(), ...b.keys()])].find((k) => JSON.stringify(a.get(k)) !== JSON.stringify(b.get(k)));
        const extra = (b.get(t) || []).filter((r) => !(a.get(t) || []).includes(r)), lost = (a.get(t) || []).filter((r) => !(b.get(t) || []).includes(r));
        problems.push(`step ${stepNo}: a ${label} that did not complete changed ECON's rows: ${t} +${JSON.stringify(extra).slice(0, 300)} -${JSON.stringify(lost).slice(0, 300)}`);
      }
      if (listingRows() !== l0) problems.push(`step ${stepNo}: a ${label} that did not complete changed a listing (K2)`);
      if (econMsgs() !== m0) problems.push(`step ${stepNo}: a ${label} that did not complete sent a socket an ECON message`);
      stat(replays ? 'held attach with replays' : 'held attach wrote nothing');
    }
    return api;
  };
  const boot = (gate) => {
    gateNow = gate ? 1 : 0;
    econ = attachChecked(() => attachEcon(hub, { ECON_ENABLED: '1', ECON_BOOK_GATE: gate ? '1' : '0', ECON_MARKET: '1' }, { now, rng, chatStore: chat, heldRetryMs: 1e9 }), 'boot');
    if (!econ && !hub.econHeld) throw new Error('ECON refused to attach');
    if (econ) attached(); else onHeld('held boot', true);
  };
  /** An attach that completed, in index.js's order. */
  const attached = () => {
    joined = new Map();
    // (1) the replay of every ECON-off merge, in YEAR's order (none before launch: the snapshot records them as done);
    if (launched) {
      pendingQ.sort((x, y) => x.at - y.at || x.g - y.g);
      for (const m of pendingQ.splice(0)) mergeModel(m.g, m.a, m.at, new Set());
    } else pendingQ.length = 0;
    // (2) the start-up reconcile (accounts deleted in chat);
    for (const w of ACCOUNTS) {
      const h = ids[w];
      if (h != null && !forgotten.has(h) && chat.accountStatus(pidOf(w)) === 'deleted') {
        for (const g of [...M.keys()]) if (holderRow(g)?.merged_into === h) forgetModel(g);
        forgetModel(h);
      }
    }
    // (3) the last step (J1, J4): the launch snapshot at the first attach that gets here (every holder YEAR has now; a
    // starter for every live declared one), and the grandfather pass with gate_on_at when the gate is on (every course
    // under way now);
    if (!launched) {
      launched = true;
      // The launch snapshot is taken before YEAR's prune: the highest holder id YEAR had at the attach.
      launchMax = attachPre ? attachPre.max0 : maxHolderId();
      for (const r of db.prepare('SELECT id FROM holders WHERE merged_into IS NULL').all()) {
        const h = Number(r.id);
        if (deptOf(h)) launchStarter.add(h);
      }
      stat(heldBeforeLaunch ? 'launch after a held attach' : 'launch');
    }
    if (gateNow && !gateOnAt) {
      gateOnAt = true;
      const rows = db.prepare(`SELECT s.holder AS h, s.course_id AS c FROM course_sessions s JOIN holders h ON h.id = s.holder
        WHERE h.merged_into IS NULL AND NOT EXISTS (SELECT 1 FROM course_completions c WHERE c.holder = s.holder AND c.course_id = s.course_id)
        GROUP BY s.holder, s.course_id ORDER BY s.holder, s.course_id`).all();
      const touched = new Set();
      for (const { h, c } of rows) {
        const r = rec(Number(h));
        r.grand.add(c);
        if (!r.enrol.some((e) => e.c === c)) r.enrol.push({ c, at: clock });
        touched.add(Number(h));
      }
      for (const h of touched) refill(h);
    }
    // (3b) books read per course, never with the legacy ticket mode: the session snapshot once (a finished
    // course counts 20 books, one under way 5 a lesson), then at every attach the class passes still held (+5 each to
    // the pass target up to 20, the rest back as bound books, passes 0); then YEAR's book rule completes every course at
    // 20 books, each paid after the holder's settle.
    const done0 = attachPre?.done0 || new Map();
    if (!gateNow) {
      if (!progressLaunched) {
        progressLaunched = true;
        for (const [h, done] of [...done0].sort((x, y) => x[0] - y[0])) {
          if (forgotten.has(h) || !isLive(h)) continue;
          const R = rec(h);
          for (const c of done) if (courseById(c) && (R.progress.get(c) || 0) < BOOKS_PER_COURSE) R.progress.set(c, BOOKS_PER_COURSE);
          for (const r of db.prepare('SELECT course_id AS c, COUNT(*) AS n FROM course_sessions WHERE holder = ? GROUP BY course_id').all(h)) {
            if (!courseById(r.c) || done.has(r.c)) continue;
            const b = Math.min(BOOKS_PER_COURSE, 5 * Number(r.n));
            if (b > (R.progress.get(r.c) || 0)) R.progress.set(r.c, b);
          }
        }
        stat('books launch pass');
      }
      for (const [h, done] of [...done0].sort((x, y) => x[0] - y[0])) {
        if (forgotten.has(h) || !isLive(h)) continue;
        const R = rec(h);
        for (const d of Object.keys(R.passes).sort()) {
          const n = R.passes[d] || 0;
          if (!(n > 0)) continue;
          const target = passTargetOf(h, d, done);
          let used = 0;
          if (target) {
            let b = R.progress.get(target) || 0;
            while (used < n && b < BOOKS_PER_COURSE) { used++; b = Math.min(BOOKS_PER_COURSE, b + 5); }
            if (used > 0) R.progress.set(target, b);
          }
          const left = n - used;
          if (left > 0) {
            expect(h, 'pass_refund', null, 0, 0, `${d} ${left}`);
            expect(h, 'pass_refund', `book.${d}`, left, 0, `${d} books`);
            stat('pass refunded as books');
          }
          if (used > 0) stat('pass converted to books');
          delete R.passes[d];
        }
      }
    }
    for (const [h, done] of [...done0].sort((x, y) => x[0] - y[0])) {
      if (forgotten.has(h) || !isLive(h)) continue;
      const got = newDone(`step ${stepNo} attach`, h, done, gateNow ? [] : dueFrom(h, done));
      if (!got.length) continue;
      ownSettle(h);
      for (const c of got) completion(h, c);
      refill(h);
      stat('attach completed a course on books');
    }
    // (4) after the commit (K2): YEAR's guest prune first, exactly the guests stale at this attach,
    // through ECON's forget; the market's first sweep expires what is due now; the held window closes;
    const pre = attachPre;
    attachPre = null;
    if (pre) {
      for (const g of pre.stale) {
        if (holderRow(g)) { problems.push(`step ${stepNo}: guest ${g}, unseen past the TTL at a completed attach, was not pruned`); continue; }
        if (!forgotten.has(g)) forgetModel(g);
        stat('prune after an attach');
        if (staleAtHold.has(g)) stat('stale guest pruned after a held attach');
      }
      for (const g of pre.guests0) {
        if (pre.stale.includes(g)) continue;
        if (!holderRow(g)) problems.push(`step ${stepNo}: guest ${g}, seen within the TTL, was deleted by an attach`);
        else if (staleAtHold.has(g)) stat('stale guest kept: seen again or clock set back');
      }
      for (const g of [...staleAtHold]) if (!holderRow(g) || !pre.stale.includes(g)) staleAtHold.delete(g);
      if (pre.stale.length) prunes.push([stepNo, pre.stale]);
    }
    for (const L of Object.values(listings)) if (!L.expired && clock >= L.expires) { L.expired = true; stat('listing expired at an attach'); }
    if (heldOpen) { windows.push({ from: heldOpen.at, to: clock, table: heldOpen.table, merge: heldOpen.merge }); heldOpen = null; }
    // (5) the adoption of every open tab (publish: a join).
    for (const c of [...hub.conns.values()]) {
      const h = year.holderIdOf(c);
      if (c.closed || h == null || !isLive(h)) continue;
      join(h); joined.set(c.id, h);
    }
  };
  const close = () => { try { hub.econHeld?.stop(); } catch { /* ignore */ } econ?.close(); econ = null; };

  // ---- the model against ECON after every step ----
  const checkModel = (label) => {
    // Listings: open until sold out, cancelled, or a sweep after their expiry (never while held, K2).
    for (const [seller, L] of Object.entries(listings)) {
      const st = rawPrepare('SELECT state FROM econ_listings WHERE id = ?').get(L.id)?.state;
      const want = L.expired ? 'expired' : 'open';
      if (st !== want) problems.push(`${label}: ${seller}'s listing ${L.id} is ${st}, the model has ${want}`);
    }
    if (!econ || readFault) return;
    for (const w of liveWho()) {
      const h = ids[w];
      if (forgotten.has(h)) continue;
      const R = rec(h);
      const want = R.tasks.map((t) => `${t.seq}:${t.deptId}:${t.place}`).join(',');
      const got = econ.store.openTasks(h).map((t) => `${t.seq}:${t.deptId}:${t.place}`).join(',');
      if (want !== got) problems.push(`${label}: ${w}'s open tasks are [${got}], the model has [${want}]`);
      const wantE = R.enrol.map((e) => e.c).sort().join(',');
      const gotE = econ.store.enrolled(h).map((e) => e.courseId).sort().join(',');
      if (wantE !== gotE) problems.push(`${label}: ${w}'s enrolments are [${gotE}], the model has [${wantE}]`);
      const st = econ.store.stateOf(h);
      if (st.silver !== R.silver) problems.push(`${label}: ${w}'s Wolf Bucks are ${st.silver}, the model has ${R.silver}`);
      const passes = (o) => Object.entries(o || {}).filter(([, n]) => n > 0).map(([d, n]) => `${d}:${n}`).sort().join(',');
      if (passes(st.passes) !== passes(R.passes)) problems.push(`${label}: ${w}'s passes are [${passes(st.passes)}], the model has [${passes(R.passes)}]`);
      // Books read per course, for the courses not finished (a finished course's count decides nothing).
      const done = doneSet(h);
      const books = (entries) => entries.filter(([c, n]) => n > 0 && !done.has(c)).map(([c, n]) => `${c}:${n}`).sort().join(',');
      if (books(Object.entries(st.progress || {})) !== books([...R.progress])) problems.push(`${label}: ${w}'s books read are [${books(Object.entries(st.progress || {}))}], the model has [${books([...R.progress])}]`);
    }
  };

  const doStep = async (s, i) => {
    stepNo = i;
    if (Number.isFinite(s.dt)) clock += s.dt;
    else if (PACED.has(s.op)) clock += PACE_MS;
    if (clock >= highClock) { highClock = clock; stalled = 0; }
    else if (stalled >= STALL_STEPS) { clock = highClock + PACE_MS; highClock = clock; stalled = 0; stat('waited out a setback'); }
    else stalled++;
    // An earlier ECON frame on the socket: index.js runs the join (or the lock) before routing it, so a market read does
    // it without taking a token from the holder's action bucket (a read has its own; its rate answer is ignored here).
    const settleFirst = async (w) => { if (v.settleFirst && econ) { await openTab(w); await frame(w, { t: 'econ_mkt_mine' }, { probe: true }); } };
    switch (s.op) {
      case 'create': {
        if (isAccount(s.who)) { ids[s.who] = Number(ys.account(pidOf(s.who)).id); chat.add(pidOf(s.who)); }
        else ids[s.who] = Number(ys.createGuest(sha256(tokenOf(s.who))).id);
        if (!s.noTab) await openTab(s.who);
        break;
      }
      case 'tab': {
        // A tab opens (YEAR binding only: a holder change ECON joins on), or a second one; `hello` also sends econ_hello.
        if (s.open) {
          const c = await openTab(s.who, { second: !!s.second });
          if (s.second && c) stat('second tab');
          if (s.hello && c) { await frame(s.who, { t: 'econ_hello' }, { tab: c }); stat('tab hello'); }
        } else await closeTab(s.who);
        break;
      }
      case 'wait': break;
      case 'econ':
        close();
        if (s.mode === 'on') boot(s.gate);
        else if (s.mode === 'refused') {
          db.exec('CREATE TABLE econ_diff_unknown (x)');
          try { if (attachEcon(hub, { ECON_ENABLED: '1' }, { now, rng, chatStore: chat, heldRetryMs: 1e9 })) problems.push('a database with an unknown object attached'); }
          finally { db.exec('DROP TABLE econ_diff_unknown'); }
          if (hub.econHeld) problems.push('a refusal is not a hold');
        }
        await drain();
        break;
      case 'restart':
        close(); boot(s.gate); await drain();
        break;
      case 'fault': {
        if (s.read) {
          // Every read of the table fails until the heal (SQLITE_BUSY): each attach holds, at its first
          // read of it (the schema check reads sqlite_master first, then econ_meta).
          readFault = s.read;
          armed = `read ${s.read}`;
          stat(`read fault on ${s.read}`);
          break;
        }
        // Every INSERT into the table fails until the heal (a disk or lock fault ECON cannot get past); on econ_meta,
        // the launch step's own keys only.
        const table = s.table || 'econ_merged';
        // Before ECON's first attach its tables do not exist yet: they are made as a first attach makes them (the
        // released schema, not launched), so the fault can be armed for that attach.
        if (!rawPrepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)) openEconStore({ yearStore: ys, now, launch: false }).detach();
        db.exec('DROP TRIGGER IF EXISTS temp.diff_fault');
        const when = table === 'econ_meta' ? ` WHEN NEW.k IN (${LAUNCH_META_KEYS.map((k) => `'${k}'`).join(', ')})` : '';
        db.exec(`CREATE TEMP TRIGGER diff_fault BEFORE INSERT ON ${table}${when} BEGIN SELECT RAISE(ABORT, '${table} fault'); END;`);
        armed = table;
        stat(`fault on ${table}`);
        break;
      }
      case 'heal':
        db.exec('DROP TRIGGER IF EXISTS temp.diff_fault');
        armed = null;
        readFault = null;
        break;
      case 'retry':
        if (!econ && hub.econHeld) {
          econ = attachChecked(() => hub.econHeld.retry(), 'retry');
          if (econ) { attached(); stat('retry attached'); } else onHeld('retry held');
          await drain();
        }
        break;
      case 'declare': {
        const h = ids[s.who];
        if (!isLive(h)) break;
        const prev = deptOf(h);
        if (prev !== s.dept) await settleFirst(s.who);
        ys.grantDeed(h, 'q:diff-level', 5000, 0, clock);
        let ok = false;
        const tab = s.via === 'socket' ? await openTab(s.who) : null;
        if (tab && yearHas(tab, 1)) {
          // year_declare on foot beside the Advisor (ADVISOR_ENABLED=1).
          const ap = year.advisorPos;
          walkConn(tab, ap.x, ap.z, { time: false });
          const n0 = tab.inbox.length;
          yearSend(tab, { t: 'year_declare', deptId: s.dept });
          await drain();
          const got = tab.inbox.slice(n0);
          ok = got.some((m) => m.t === 'year_declared');
          const err = got.find((m) => m.t === 'year_err');
          if (!ok && ['must_be_on_foot', 'not_at_advisor', 'level_required', 'visitor', 'invalid_department', undefined].includes(err?.code)) {
            problems.push(`step ${i} declare ${s.who} ${s.dept} beside the Advisor: ${JSON.stringify(err || got.map((m) => m.t))}`);
          }
          stat('socket declare');
        } else {
          if (s.via === 'socket') stat('socket declare sent to the store (YEAR rate)');
          let r;
          try { r = ys.declareDepartment(h, s.dept, 5, clock); } catch { r = { ok: false }; }
          ok = !!r?.ok;
        }
        if (ok && econ && prev !== s.dept) {
          ownSettle(h);
          if (prev == null && !rec(h).starter) { rec(h).starter = true; rec(h).value = true; expect(h, 'starter', 'chest.book', STARTER_GRANT.chests, grant(h, STARTER_GRANT.silver), null); }
          refill(h);
        }
        await drain();
        break;
      }
      case 'session': {
        const h = ids[s.who], c = courseById(s.course);
        if (!isLive(h)) break;
        let gv = null;
        if (econ) {
          await settleFirst(s.who);
          // year_class_start asks ECON's canStart first (a settle when the gate is in force and the holder owes).
          if (gateOn() && debt(h)) { ownSettle(h); refill(h); }
          gv = verdict(h, c);
        }
        const n = sessionsOf(h, c.id) + 1, declared = !!deptOf(h);
        const before = doneSet(h);
        const predicted = booksRule() ? dueCourses(h) : null;
        // Through YEAR's socket when YEAR would start this very course now and admit the frames; else YEAR's store.
        let route = null;
        const tab = s.via ? await openTab(s.who) : null;
        if (s.via) {
          const chk = ys.canStartSession(h, c.deptId, 0, clock);
          const need = s.via === 'socket' ? 1 + CLASS_STEPS_PER_SESSION : 1;
          if (tab && chk?.ok && chk.course?.id === c.id && !ys.stateOf(h)?.needsDeclaration && yearHas(tab, need)) route = s.via;
          else stat(`${s.via} session sent to the store`);
        }
        let ok = false;
        if (route) {
          const d = campus.departments.get(c.deptId);
          walkConn(tab, d.x, d.z, { time: false });
          const n0 = tab.inbox.length;
          yearSend(tab, { t: 'year_class_start', deptId: c.deptId, gameCapable: route === 'socket' });
          await drain();
          const ch = tab.inbox.slice(n0).find((m) => m.t === 'year_class_challenge');
          if (route === 'socket' && ch) {
            for (let k = 0; k < ch.lesson.steps.length; k++) {
              yearSend(tab, { t: 'year_class_answer', cid: ch.cid, step: k, answer: ch.lesson.steps[k].choices.indexOf('Right') });
              await drain();
            }
          }
          const got = tab.inbox.slice(n0);
          const err = got.find((m) => m.t === 'year_err');
          ok = sessionsOf(h, c.id) === n;
          if (gv && !gv.ok) {
            if (ok || err?.code !== gv.code) problems.push(`step ${i} session ${s.who} ${c.id}: the model refuses ${gv.code}, YEAR's class start answered ${JSON.stringify(err)} (${ok ? 'counted' : 'not counted'})`);
            stat('canStart refused: ' + gv.code);
            await drain();
            break;
          }
          if (!ok) problems.push(`step ${i} session ${s.who} ${c.id} (${route}): not counted (${JSON.stringify(err || got.map((m) => m.t))})`);
          else stat(route === 'socket' ? 'mini-game class session' : 'timed class session');
        } else {
          if (econ) {
            const v0 = gateHooks?.canStart?.(h, c, tabOf(s.who));
            if (!!v0?.ok !== gv.ok || (!gv.ok && v0?.code !== gv.code)) problems.push(`step ${i} session ${s.who} ${c.id}: canStart answered ${JSON.stringify(v0)}, the model ${JSON.stringify(gv)}`);
            if (!gv.ok || !v0?.ok) { stat('canStart refused: ' + (gv.code || v0?.code)); break; }
          }
          let r;
          try { r = ys.recordCourseSession(h, c.id, 0, clock); } catch (err) { r = { ok: false, err: String(err?.message || err) }; }
          ok = !!r?.ok;
        }
        if (ok && econ) {
          ownSettle(h);
          if (!gv.free) rec(h).passes[c.deptId] = (rec(h).passes[c.deptId] || 0) - 1;
          const note = `${c.id}#${n}`;
          if (gateNow) {
            // The dormant book gate keeps its one session chest per lesson, for a declared holder.
            if (declared && !rec(h).notes.has(note)) { rec(h).notes.add(note); rec(h).value = true; expect(h, 'session_chest', 'chest.book', 1, 0, note); }
          } else if (!rec(h).notes.has(`books ${note}`)) {
            // Every counted lesson gives LESSON_BOOKS bound Skill Books of its own course, declared or not.
            rec(h).notes.add(`books ${note}`); rec(h).value = true; expect(h, 'lesson_books', courseBookId(c.id), LESSON_BOOKS, 0, note);
          }
          if (!gateNow && deptOf(h)) {
            // The lesson puts its course on a declared holder's plan when the enrolment rule allows (not grandfathered).
            const R = rec(h);
            if (!R.enrol.some((e) => e.c === c.id)) {
              const rule = enrolRule(h, c.id, false);
              if (!rule) { R.enrol.push({ c: c.id, at: clock }); stat('lesson enrolled its course'); } else stat('lesson did not enrol: ' + rule);
            }
          }
          for (const done of newDone(`step ${i} session ${s.who} ${c.id}`, h, before, predicted)) completion(h, done);
          refill(h);
          if (!gv.free) stat('session used a pass');
        }
        if (ok && !econ && hub.econHeld) stat('session while held');
        if (ok && s.dt < 0) stat('session after a setback');
        await drain();
        break;
      }
      case 'quest': {
        const h = ids[s.who], c = courseById(s.course);
        if (!isLive(h)) break;
        const before = doneSet(h);
        const predicted = booksRule() ? dueCourses(h) : null;
        try { ys.grantDeed(h, 'q:' + c.questId, 0, 0, clock, { completeCourses: true }); } catch { /* a refused quest changes nothing */ }
        const done = newDone(`step ${i} quest ${s.who} ${c.id}`, h, before, predicted);
        if (done.length) stat(done.length > 1 ? 'quest completing two courses' : 'quest completion');
        if (done.length && econ) { ownSettle(h); for (const x of done) completion(h, x); refill(h); }
        await drain();
        break;
      }
      case 'enrol': case 'unenrol': {
        const h = ids[s.who];
        if (!econ || !isLive(h)) break;
        await openTab(s.who);
        const msg = { t: s.op === 'enrol' ? 'econ_enrol' : 'econ_unenrol', courseId: s.course, req: nextReq() };
        entered(tabOf(s.who), h); // the lock, then the rule
        const R = rec(h);
        let want;
        if (s.op === 'enrol') want = enrolWant(h, s.course);
        else if (R.enrol.some((e) => e.c === s.course)) { R.enrol = R.enrol.filter((e) => e.c !== s.course); refill(h); want = 'ok'; }
        else want = 'not_enrolled';
        const res = await frame(s.who, msg, { model: false });
        const gotCode = res?.ok ? 'ok' : res?.code;
        if (gotCode !== want) problems.push(`step ${i} ${s.op} ${s.who} ${s.course}: ECON answered ${gotCode}, the model ${want}`);
        stat(`${s.op} ${want}`);
        if (s.replay && res) await resend(s.who, msg, res);
        break;
      }
      case 'adjust': {
        const h = ids[s.who];
        if (!econ || !isLive(h)) break;
        // The admin write settles the holder first in its transaction; a refusal rolls the settle back too.
        const R = rec(h);
        const saved = { enrol: [...R.enrol], starter: R.starter, welcome: R.welcome, value: R.value, silver: R.silver, n: expected.length };
        ownSettle(h);
        let delta = s.kind ? { kind: s.kind, qty: s.qty } : { silver: s.silver };
        if (s.fill != null) {
          const silver = MAX_SILVER - s.fill - R.silver;
          if (silver === 0) { Object.assign(R, { enrol: saved.enrol, starter: saved.starter, welcome: saved.welcome, value: saved.value, silver: saved.silver }); expected.length = saved.n; stat('fill: already there'); break; }
          delta = { silver };
        }
        const want = delta.silver != null && R.silver + delta.silver > MAX_SILVER ? 'silver_cap'
          : delta.silver != null && R.silver + delta.silver < 0 ? 'not_enough_silver' : 'ok';
        const r = adjust(ys, econ.store, h, delta, 'diff fixture', clock);
        const got = r?.ok ? 'ok' : r?.code;
        if (got !== want) problems.push(`step ${i} adjust ${s.who} ${JSON.stringify(delta)}: ECON answered ${got}, the model ${want}`);
        if (want !== 'ok') {
          Object.assign(R, { enrol: saved.enrol, starter: saved.starter, welcome: saved.welcome, value: saved.value, silver: saved.silver });
          expected.length = saved.n;
          stat(`adjust refused: ${want}`);
          break;
        }
        expect(h, 'admin', delta.kind || null, delta.kind ? delta.qty : 0, delta.kind ? 0 : delta.silver, null);
        if (delta.silver != null) R.silver += delta.silver;
        if ((delta.silver || 0) > 0 || (delta.qty || 0) > 0) R.value = true;
        refill(h);
        stat(s.fill != null ? 'adjust fill to the ceiling' : delta.kind ? (delta.qty < 0 ? 'adjust item -' : 'adjust item +') : delta.silver < 0 ? 'adjust silver -' : 'adjust silver +');
        await drain();
        break;
      }
      case 'expect': {
        const st = econ ? econ.store.stateOf(ids[s.who]) : null;
        if (st?.silver !== s.silver) problems.push(`expect ${s.who} silver ${s.silver}, got ${st?.silver}`);
        break;
      }
      case 'claim': {
        const h = ids[s.who];
        if (!econ || !isLive(h)) break;
        await openTab(s.who);
        if (v.claimHello) await frame(s.who, { t: 'econ_hello' });
        // A tab whose last join failed (a join fault with nothing after it) records no arrival at a place (K3); the
        // client asks again with econ_hello after its econ_err, so it is joined before it walks to the task.
        else if (econ._internals.joinedOf(tabOf(s.who)) !== h) { await frame(s.who, { t: 'econ_hello' }); stat('claim: the tab joined again first'); }
        const view = (tabOf(s.who)?.econ?.tasks || []).map((t) => `${t.taskId}:${t.deptId}`).join(',');
        const model = rec(h).tasks.map((t) => `${t.seq}:${t.deptId}`).join(',');
        if (view !== model) problems.push(`step ${i} claim ${s.who}: the tab was shown [${view}], the model has [${model}]`);
        const ok = allowed(h);
        const t = rec(h).tasks.find((x) => ok.has(x.deptId));
        if (!t) { stat('claim: no task'); break; }
        clock += TASK_MIN_GAP_MS + 1000;
        walkTo(s.who, t.place);
        clock += 1100; hub.tick();
        clock += TASK_DWELL_MS + 100; hub.tick();
        // The 20 s gap runs from the last claim the account kept. retryMs is capped at one full gap, so after a clock
        // setback it says 20 000 while the real wait lasts until the last claim plus 20 s (spec D1 refusals, a documented
        // limit). The model predicts the exact refusal, then waits until the real due time and claims.
        const last = rec(h).lastTaskAt;
        if (last != null && clock < last + TASK_MIN_GAP_MS) {
          const wait = Math.min(TASK_MIN_GAP_MS, Math.max(1, last + TASK_MIN_GAP_MS - clock));
          const early = await frame(s.who, { t: 'econ_task', taskId: t.seq });
          if (early?.ok || early?.code !== 'task_too_soon' || early?.retryMs !== wait) {
            problems.push(`step ${i} claim ${s.who} task ${t.seq}: the model expects task_too_soon ${wait} ms, ECON answered ${JSON.stringify(early)}`);
          }
          stat('claim too soon after a setback');
          clock = Math.max(clock + wait, last + TASK_MIN_GAP_MS); hub.tick();
        }
        const r = await frame(s.who, { t: 'econ_task', taskId: t.seq });
        if (r?.ok) stat(payClaim(h, t) ? 'claim paid with bonus' : 'claim paid');
        else problems.push(`step ${i} claim ${s.who} task ${t.seq}: the model expects it to pay, ECON answered ${JSON.stringify(r)}`);
        await drain();
        break;
      }
      case 'dup': {
        // Two frames at once on two tabs of one holder (no drain between them).
        const w = s.who, h = ids[w];
        if (!econ || !isLive(h)) break;
        await openTab(w);
        await openTab(w, { second: true });
        const [t1, t2] = tabsOf(w);
        if (!t2) break;
        const both = async (m1, m2) => {
          const n1 = t1.inbox.length, n2 = t2.inbox.length;
          t1.deliver(m1); t2.deliver(m2);
          await drain();
          return [resultOf(t1, n1, m1.req), resultOf(t2, n2, m2.req)];
        };
        const code = (r) => (r?.ok ? 'ok' : r?.code);
        if (s.kind === 'hello') {
          join(h); joined.set(t1.id, h); join(h); joined.set(t2.id, h);
          await both({ t: 'econ_hello' }, { t: 'econ_hello' });
        } else if (s.kind === 'enrol' || s.kind === 'page') {
          const m = (x) => (s.kind === 'enrol' ? { t: 'econ_enrol', courseId: s.course, req: nextReq() } : { t: 'econ_page_buy', req: nextReq() });
          const m1 = m(), m2 = m();
          const wantOf = () => (s.kind === 'enrol' ? enrolWant(h, s.course) : pageWant(h));
          entered(t1, h); const w1 = wantOf();
          entered(t2, h); const w2 = wantOf();
          const [r1, r2] = await both(m1, m2);
          if (code(r1) !== w1 || code(r2) !== w2) problems.push(`step ${i} ${s.kind} on two tabs at once: ECON answered ${code(r1)}, ${code(r2)}; the model ${w1}, ${w2}`);
        } else if (s.kind === 'claim') {
          const ok = allowed(h);
          const t = rec(h).tasks.find((x) => ok.has(x.deptId));
          if (!t) { stat('dup claim: no task'); break; }
          clock += TASK_MIN_GAP_MS + 1000;
          walkTo(w, t.place, t1);
          const pl = campus.placeByName.get(String(t.place).toLowerCase());
          walkConn(t2, pl.x, pl.z, { time: false });
          clock += 1100; hub.tick();
          clock += TASK_DWELL_MS + 100; hub.tick();
          const last = rec(h).lastTaskAt;
          if (last != null && clock < last + TASK_MIN_GAP_MS) { clock = last + TASK_MIN_GAP_MS; hub.tick(); }
          entered(t1, h); entered(t2, h);
          const [r1, r2] = await both({ t: 'econ_task', taskId: t.seq, req: nextReq() }, { t: 'econ_task', taskId: t.seq, req: nextReq() });
          if (!r1?.ok || r2?.ok) problems.push(`step ${i} one task claimed on two tabs at once: ECON answered ${JSON.stringify(r1)}, ${JSON.stringify(r2)}; the model: the first pays, the second is refused`);
          if (r1?.ok) payClaim(h, t);
          for (const r of [r1, r2]) if (r?.code === 'rate') problems.push(`step ${i}: a claim was rate limited`);
        }
        stat(`dup ${s.kind}`);
        break;
      }
      case 'open': case 'read': case 'wear': case 'sell': case 'destroy': case 'unwear': case 'page': {
        const w = s.who, h = ids[w];
        if (!econ || !isLive(h)) break;
        await openTab(w);
        const cat = (x) => itemById(x.kind)?.category;
        let msg = null, book = null;
        if (s.op === 'open') { const it = viewItem(w, (x) => ['chest', 'box'].includes(cat(x))); if (it) msg = { t: 'econ_use', itemId: it.id }; }
        if (s.op === 'read') { const it = viewItem(w, (x) => cat(x) === 'book'); if (it) { msg = { t: 'econ_use', itemId: it.id }; book = it.kind; } }
        if (s.op === 'wear') { const it = viewItem(w, (x) => cat(x) === 'wear'); if (it) msg = { t: 'econ_use', itemId: it.id }; }
        if (s.op === 'unwear') { const it = itemsOf(w).find((x) => x.place === 'worn'); if (it) msg = { t: 'econ_unwear', wearSlot: it.wearSlot }; }
        if (s.op === 'destroy') { const it = viewItem(w, (x) => x.kind === s.kind); if (it) msg = { t: 'econ_destroy', itemId: it.id, qty: 1 }; }
        if (s.op === 'page') msg = { t: 'econ_page_buy' };
        if (s.op === 'sell') {
          const it = viewItem(w, (x) => cat(x) === 'book' && !x.bound);
          if (it) { walkTo(w, OWNER_ANSWERS.marketPlace); msg = { t: 'econ_counter_sell', kind: it.kind, qty: 1 }; }
        }
        if (!msg) { stat(`${s.op}: nothing to use`); break; }
        rollRng = mulberry32(1000 + i);
        msg.req = nextReq();
        entered(tabOf(w), h); // the lock, then the action
        const done0 = doneSet(h);
        const want = s.op === 'page' ? pageWant(h) : s.op === 'read' ? readWant(h, book) : null;
        const predicted = s.op === 'read' && !gateNow && want === 'ok' ? dueCourses(h) : [];
        const r = await frame(w, msg, { model: false });
        if (want != null) {
          const got = r?.ok ? 'ok' : s.op === 'read' && r?.code === 'no_use' ? r.reason : r?.code;
          if (got !== want) problems.push(`step ${i} ${s.op} ${w}${book ? ' ' + book : ''}: ECON answered ${JSON.stringify(r)}, the model ${want}`);
        }
        // A book read for a course runs YEAR's completion check in the same transaction: at BOOKS_PER_COURSE
        // the course completes and pays its reward, after the holder's settle.
        if (s.op === 'read' && !gateNow) {
          const done = newDone(`step ${i} read ${w}`, h, done0, predicted);
          if (done.length) { ownSettle(h); for (const x of done) completion(h, x); refill(h); stat('read completed a course'); }
        }
        // The counter pays COUNTER.bookPrice per book (its own caps decide; the model's Wolf Bucks follow the answer).
        if (s.op === 'sell' && r?.ok) rec(h).silver += COUNTER.bookPrice;
        stat(r?.ok ? s.op : `${s.op} refused: ${s.op === 'read' && r?.code === 'no_use' ? r.reason : r?.code}`);
        if (s.replay && r) { rollRng = mulberry32(1000 + i); await resend(w, msg, r); }
        break;
      }
      case 'trade': case 'list': case 'buy': {
        const seller = s.op === 'list' ? s.who : s.seller;
        const buyer = s.op === 'trade' ? s.buyer : s.op === 'buy' ? s.who : null;
        const sh = ids[seller], bh = buyer ? ids[buyer] : null;
        if (!econ) break;
        let listing = s.op === 'buy' ? listings[seller] : null;
        if (s.op !== 'buy') {
          if (!isLive(sh)) break;
          await openTab(seller);
          // One or two books in one listing (multi-quantity).
          const qty = s.qty || 1;
          const it = viewItem(seller, (x) => itemById(x.kind)?.tradeable === true && itemById(x.kind)?.category === 'book' && !x.bound && x.qty >= qty);
          if (!it) { stat('list: no book'); break; }
          walkToMarket(seller);
          const unit = itemById(it.kind).band.min;
          const want = listWhy(sh, qty, unit);
          const r = await frame(seller, { t: 'econ_mkt_list', itemId: it.id, qty, unit });
          if (!!r?.ok !== !want || (want && r?.code !== want)) problems.push(`step ${i}: list by ${seller}: the model says ${want || 'ok'}, ECON answered ${JSON.stringify(r)}`);
          if (want) { stat('list refused: ' + want); break; }
          if (!r?.ok) break;
          rec(sh).silver -= percentOf(qty, unit, MARKET.feePercent);
          stat(qty > 1 ? 'list two books' : 'list');
          listing = { id: r.listingId, unit, left: qty, expires: clock + MARKET.expiryMs, expired: false };
          const exp = Number(econ.store.listingById(r.listingId)?.expires);
          if (exp !== listing.expires) problems.push(`step ${i}: listing ${r.listingId} expires at ${exp}, the model ${listing.expires}`);
          if (s.op === 'list') { listings[seller] = listing; break; }
        }
        if (!listing) break;
        // A buy of part of a listing (bq of what is left); an expired listing (swept, or past its time) is refused.
        const bq = Math.min(s.bq || 1, listing.left);
        const gone = listing.expired || clock >= listing.expires;
        let bought = false;
        if (bh != null && isLive(bh) && !s.cancel) {
          await openTab(buyer);
          walkToMarket(buyer);
          // The listing is open in the model (not expired, its seller live): the buy settles the seller first.
          const settles = isLive(sh) && !listing.expired && !(bq > listing.left);
          const want = buyWhy(bh, sh, listing, bq);
          const r = await frame(buyer, { t: 'econ_mkt_buy', listingId: listing.id, qty: bq, expectUnit: listing.unit });
          bought = !want;
          if (!!r?.ok !== !want || (want && r?.code !== want)) problems.push(`step ${i}: buy by ${buyer}: the model says ${want || 'ok'}, ECON answered ${JSON.stringify(r)}`);
          if (gone && want !== 'listing_gone') problems.push(`step ${i}: the model would buy an expired listing`);
          // onBuy settles the seller while the listing is open, debt or not (it may be locked: no tab joined it since
          // the boot), in the buy's own transaction: a refused buy rolls the settle back.
          if (bought && settles) { ownSettle(sh); refill(sh); }
          if (bought) {
            rec(bh).silver -= bq * listing.unit;
            rec(sh).silver += bq * listing.unit - percentOf(bq, listing.unit, MARKET.taxPercent);
            listing.left -= bq;
          }
          if (!bought) stat(gone ? 'buy refused: expired listing' : 'buy refused: ' + want);
          else if (s.bq) stat(listing.left > 0 ? 'partial buy' : 'buy to the last book');
          else stat(s.op === 'buy' ? 'locked-seller buy' : 'buy');
        }
        // Kept open for a later buy or its expiry; otherwise what is left is cancelled (an expired one is refused).
        if (s.keep && listing.left > 0 && !gone) { listings[seller] = listing; break; }
        if (listing.left > 0 && isLive(sh)) {
          await openTab(seller);
          walkTo(seller, OWNER_ANSWERS.marketPlace);
          const r = await frame(seller, { t: 'econ_mkt_cancel', listingId: listing.id });
          // The model: an open listing is cancelled; an expired one is refused.
          if (!!r?.ok === gone) problems.push(`step ${i}: cancel of ${gone ? 'an expired' : 'an open'} listing by ${seller}: ECON answered ${JSON.stringify(r)}`);
          if (!gone) stat(s.cancel && s.op === 'buy' ? 'cancel the rest' : 'cancel');
        }
        delete listings[seller];
        break;
      }
      case 'midnight': {
        // A tab stays at Joe's across Reno midnight. With no frame from it, the last state
        // it has shows the new day once the tick ran (the new week's rack, counterLeft and bonusLeft full again): the
        // tick pushed it, or nothing in it changed (one push per change). A socket that did not join gets nothing (K3).
        // The clock moves to the next Reno day in every case (YEAR alone moves it the same way, shadowYear).
        const h = ids[s.who];
        const hi = nextRenoDay(clock);
        const c = econ && isLive(h) ? await openTab(s.who) : null;
        if (!c) { clock = hi + (s.after || 0); break; }
        walkTo(s.who, OWNER_ANSWERS.marketPlace, c); await drain();
        clock = hi - 1000; hub.tick(); await drain();
        const n = c.inbox.length;
        clock = hi + (s.after || 0); hub.tick(); await drain();
        const got = c.inbox.slice(n).filter((m) => m.t === 'econ_state');
        if (econ._internals.joinedOf(c) !== h) {
          if (got.length) problems.push(`step ${i}: ${s.who}'s socket, not joined, was sent econ_state at Reno midnight`);
          stat('midnight: not joined');
          break;
        }
        if (debt(h)) { stat('midnight: locked'); break; } // a locked holder's state is not shown (spec 10)
        const st = c.econ; // the last econ_state this tab got
        const rack = storeRack(renoWeekKey(clock)).map((it) => it.id);
        if (got.length) stat('midnight at Joe\'s: pushed');
        if (!st) problems.push(`step ${i}: ${s.who} at Joe's across Reno midnight has no econ_state`);
        else if (JSON.stringify(st.rack) !== JSON.stringify(rack) || st.caps?.counterLeft !== COUNTER.dailyBooks || st.caps?.bonusLeft !== TASK_BONUS_PER_DAY) {
          problems.push(`step ${i}: the state at Reno midnight has rack ${JSON.stringify(st.rack)}, counterLeft ${st.caps?.counterLeft}, bonusLeft ${st.caps?.bonusLeft}; the new day has ${JSON.stringify(rack)}, ${COUNTER.dailyBooks}, ${TASK_BONUS_PER_DAY}`);
        }
        stat(renoWeekKey(hi - 1000) !== renoWeekKey(hi) ? 'midnight at Joe\'s: a new week' : 'midnight at Joe\'s');
        break;
      }
      case 'sweep': {
        // The market's 60 s sweep (its timer, run here at the history's clock): expires every listing due now.
        if (!econ?.market) { stat('sweep while held (no market)'); break; }
        econ.market.sweep();
        for (const L of Object.values(listings)) if (!L.expired && clock >= L.expires) { L.expired = true; stat('listing expired by the sweep'); }
        await drain();
        break;
      }
      case 'jfault': {
        await joinFault(s, i);
        break;
      }
      case 'prune': {
        const g = ids[s.guest];
        if (!isLive(g)) break;
        await closeAll(s.guest);
        db.prepare('UPDATE holders SET last_seen = 0 WHERE id = ?').run(g);
        try { ys.pruneGuests(1); } catch { /* a refused prune changes nothing */ }
        if (!holderRow(g)) { forgetModel(g); stat('prune'); }
        await drain();
        break;
      }
      case 'forget': {
        const h = ids[s.who];
        if (!isLive(h)) break;
        await closeAll(s.who);
        chat.remove(pidOf(s.who));
        stat('forget');
        break;
      }
      case 'merge': {
        const g = ids[s.guest], a = ids[s.into];
        if (!isLive(g) || !isLive(a)) break;
        if (econ) {
          await settleFirst(s.into);
          if (v.signIn === 'hello') { await openTab(s.into); await frame(s.into, { t: 'econ_hello' }); }
          if (v.signIn === 'guestHello' && !v.offline && tabOf(s.guest)) await frame(s.guest, { t: 'econ_hello' });
        }
        checkModel(`step ${i} merge (its touches before the merge)`);
        const wasOn = !!econ, offline = wasOn && v.offline, gate = gateNow;
        if (offline) close();
        const guestDone = doneSet(g), accountDone = doneSet(a);
        let merged = false, via = null, signer = null;
        const gt = s.via === 'pageload' ? null : tabOf(s.guest);
        // YEAR gives every other tab of the guest a fresh guest at a sign-in merge; the harness closes them first.
        await closeAll(s.guest, gt);
        if (s.via === 'pageload') {
          // A page load signed in, holding the guest's token: a new tab of the account says year_hello { token }. YEAR
          // binds the account first (a holder change: ECON joins it), then merges the guest (ensureHolder).
          signer = newConn(s.into);
          if (econ) entered(signer, a);
          signer.deliver({ t: 'year_hello', token: tokenOf(s.guest) });
          via = 'page-load sign-in merge';
        } else if (gt) {
          // The guest's own tab signs in (checkAccountTransition): YEAR binds the account first (a holder change: ECON
          // joins it, before the merge), then merges the guest and re-binds the account's tabs.
          gt.account = { pid: pidOf(s.into), displayName: `Player ${s.into}` };
          if (s.mid) await midFrame(gt, 'sign-in');
          if (econ) entered(gt, a);
          gt.deliver({ t: 'year_hello' });
          signer = gt;
          via = 'tab sign-in merge';
        } else {
          try { merged = !!ys.mergeGuestToAccount(g, a, clock)?.merged; } catch { merged = false; }
        }
        if (signer) {
          signer.who = s.into;
          merged = holderRow(g)?.merged_into === a;
          if (year.holderIdOf(signer) !== a) problems.push(`step ${i}: the signing-in tab is not bound to ${s.into}`);
        }
        if (merged) {
          if (econ) {
            mergeModel(g, a, clock, guestDone, { aDone0: accountDone, aNew: [...doneSet(a)].filter((c) => !accountDone.has(c)) });
            stat('live merge');
            // account_merged: every tab of the account hears it (a join where one has not joined the account yet).
            if (signer) for (const c of tabsOf(s.into)) entered(c, a);
          } else {
            pendingQ.push({ g, a, at: clock });
            stat(offline ? 'offline merge' : 'merge with ECON off');
          }
          if (via) stat(via);
        }
        await drain();
        if (offline) { boot(gate); await drain(); }
        break;
      }
      case 'signout': {
        // An account's tab signs out (its sign-in is gone, YEAR re-binds it to a fresh guest at its next frame), then
        // says year_hello with the guest token the browser holds (that guest when it is live, else another fresh guest).
        const a = ids[s.who];
        if (!isAccount(s.who) || !isLive(a)) break;
        const c = await openTab(s.who);
        if (!c) break;
        c.account = null;
        if (s.mid) await midFrame(c, 'sign-out');
        const to = s.to && ids[s.to] != null && isLive(ids[s.to]) && !isAccount(s.to) ? s.to : null;
        const max0 = maxHolderId();
        c.deliver(s.to ? { t: 'year_hello', token: tokenOf(s.to) } : { t: 'year_hello' });
        const made = db.prepare('SELECT id FROM holders WHERE id > ? ORDER BY id').all(max0).map((r) => Number(r.id));
        if (made.length !== (to ? 1 : 2)) problems.push(`step ${i}: a sign-out made ${made.length} guests, the model ${to ? 1 : 2}`);
        const names = made.map((id) => { const n = `F${fresh.length + 1}`; fresh.push(n); ids[n] = id; return n; });
        if (econ) for (const h of [made[0], to ? ids[to] : made[1]]) if (h != null) entered(c, h);
        c.who = to || names[names.length - 1];
        if (year.holderIdOf(c) !== ids[c.who]) problems.push(`step ${i}: the signed-out tab is bound to ${year.holderIdOf(c)}, not ${c.who}`);
        stat(to ? 'sign-out to a held guest' : 'sign-out to a fresh guest');
        await drain();
        break;
      }
      case 'switch': {
        // One socket switches accounts: its sign-in changes, then year_hello (YEAR binds the other account: a join).
        const a = ids[s.who], b = ids[s.to];
        if (!isLive(a) || !isLive(b)) break;
        const c = await openTab(s.who);
        if (!c) break;
        c.account = { pid: pidOf(s.to), displayName: `Player ${s.to}` };
        if (s.mid) await midFrame(c, 'switch');
        if (econ) entered(c, b);
        c.deliver({ t: 'year_hello' });
        c.who = s.to;
        if (year.holderIdOf(c) !== b) problems.push(`step ${i}: the switched tab is not bound to ${s.to}`);
        stat('account switch');
        await drain();
        break;
      }
      default: throw new Error('unknown step ' + s.op);
    }
  };

  try {
    for (let i = 0; i < steps.length; i++) {
      if (process.env.DIFF_LOG) console.error(JSON.stringify({ step: i, ...steps[i] }));
      await doStep(steps[i], i);
      checkModel(`step ${i} ${steps[i].op}`);
    }
    const pre = launched ? snapshot(db) : null;
    // The final settle, the same in every variant: the fault healed, ECON on (a held ECON retried or booted), every live
    // holder's tab says econ_hello.
    stepNo = steps.length;
    db.exec('DROP TRIGGER IF EXISTS temp.diff_fault');
    armed = null;
    readFault = null; joinReadFault = false;
    if (!econ && hub.econHeld) { econ = attachChecked(() => hub.econHeld.retry(), 'retry'); if (econ) attached(); else onHeld('final retry held'); }
    if (!econ) boot(0);
    await drain();
    clock = Math.max(clock, highClock) + PACE_MS;
    for (const w of liveWho()) if (!forgotten.has(ids[w]) && (WHO.includes(w) || tabOf(w))) { await openTab(w); await frame(w, { t: 'econ_hello' }); }
    checkModel('final settle');
    for (const w of allWho()) if (ids[w] != null && !holderRow(ids[w]) && !forgotten.has(ids[w])) forgetModel(ids[w]);
    const post = snapshot(db);
    problems.push(...exactGrants(db, expected), ...econ.store.checkInvariants().map((x) => 'invariant: ' + JSON.stringify(x)));
    // The report lists held windows only (J6): exactly the model's (start, end), each with its reason.
    const held = econ.store.ungranted().held || {};
    if (Object.keys(held).some((k) => k !== 'windows')) problems.push(`the report's held section has ${Object.keys(held)} (windows only, J6)`);
    const got = Array.isArray(held.windows) ? held.windows : [];
    const key = (xs) => xs.map((w) => `${w.from}..${w.to}`).join(',');
    if (key(got) !== key(windows)) problems.push(`held windows [${key(got)}], the model has [${key(windows)}]`);
    else {
      got.forEach((w, k) => {
        const m = windows[k], merge = m.merge ? ` \\(replaying guest ${m.merge.g} into account ${m.merge.a}\\)` : '';
        const re = m.table === 'econ_merged' ? new RegExp(`^replay${merge}: `) : /^(replay|launch)\b.*: ./;
        if (typeof w.reason !== 'string' || !re.test(w.reason)) problems.push(`held window ${k} has the reason ${JSON.stringify(w.reason)} (a fault on ${m.table})`);
      });
      if (got.length) stat('held windows reported');
    }
    return { pre, post, problems, stats, year: yearFacts(db), prunes };
  } finally {
    for (const c of conns) c?.close?.();
    close();
    year.close();
    chat.close();
  }
}

/** The exact oracle: the grant and marker rows ECON wrote are exactly the model's, as a multiset. */
function exactGrants(db, expected) {
  const actual = [];
  for (const r of db.prepare('SELECT holder, kind, item_kind, qty_delta AS q, silver_delta AS s, note FROM econ_ledger ORDER BY id').all()) {
    if (!GRANT_KINDS.has(r.kind)) continue;
    actual.push(rowKey(Number(r.holder), r.kind, r.item_kind, Number(r.q), Number(r.s), r.kind === 'admin' ? null : r.note));
  }
  const count = (xs) => xs.reduce((m, x) => m.set(x, (m.get(x) || 0) + 1), new Map());
  const want = count(expected), have = count(actual);
  const out = [];
  for (const [k, n] of want) if ((have.get(k) || 0) < n) out.push(`missing row ${k} (${have.get(k) || 0} of ${n})`);
  for (const [k, n] of have) if ((want.get(k) || 0) < n) out.push(`extra row ${k} (${n}, expected ${want.get(k) || 0})`);
  return out;
}

const allRows = (db, sql) => db.prepare(sql).all().map((r) => Object.values(r).map((x) => (typeof x === 'bigint' ? Number(x) : x)).join('|'));
/** YEAR's facts ECON must never change (compared with a run of YEAR alone). */
function yearFacts(db) {
  return {
    holders: allRows(db, 'SELECT id, kind, department, merged_into FROM holders ORDER BY id'),
    sessions: allRows(db, 'SELECT holder, course_id, COUNT(*) FROM course_sessions GROUP BY holder, course_id ORDER BY holder, course_id'),
    completions: allRows(db, 'SELECT holder, course_id FROM course_completions ORDER BY holder, course_id'),
  };
}

/** The comparable state: YEAR's rows ECON can affect, and ECON's value, tasks and markers (never ids or revisions). */
function snapshot(db) {
  const all = (sql) => allRows(db, sql);
  return {
    ...yearFacts(db),
    wallets: all("SELECT holder, silver, bag_pages, guest_merged_at FROM econ_wallet WHERE silver <> 0 OR bag_pages <> 1 OR guest_merged_at IS NOT NULL ORDER BY holder"),
    items: all('SELECT holder, kind, qty, bound, bind_contents, place, wear_slot FROM econ_items ORDER BY holder, kind, place, qty, bound, bind_contents, wear_slot'),
    passes: all('SELECT holder, dept_id, n FROM econ_passes WHERE n > 0 ORDER BY holder, dept_id'),
    enrol: all('SELECT holder, course_id FROM econ_enrol ORDER BY holder, course_id'),
    // A task claim's note names its task seq, which depends on how many top-ups ran: the day and whether it paid count.
    ledger: all(`SELECT holder, kind, item_kind, qty_delta, silver_delta, dept_id, pass_delta,
      CASE WHEN kind = 'task_reward' THEN substr(note, 1, instr(note, '#') - 1) || CASE WHEN instr(note, ' ') > 0 THEN ' paid' ELSE '' END ELSE note END
      FROM econ_ledger ORDER BY holder, id`),
    openTasks: all('SELECT holder, seq, dept_id, place FROM econ_tasks ORDER BY holder, seq'),
    markers: [
      ...all("SELECT 'gf', holder, course_id FROM econ_grandfather ORDER BY holder, course_id"),
      ...all("SELECT 'merged', guest, account, at FROM econ_merged ORDER BY guest"),
      ...all("SELECT 'launch', holder FROM econ_launch_starter ORDER BY holder"),
      ...all("SELECT 'baseline', holder, course_id FROM econ_course_baseline ORDER BY holder, course_id"),
    ],
  };
}

const TASKS_KEY = 'openTasks';
function firstDiff(x, y, { tasks = false } = {}) {
  for (const k of Object.keys(x)) {
    if (k === TASKS_KEY && !tasks) continue;
    const a = JSON.stringify(x[k]), b = JSON.stringify(y[k]);
    if (a !== b) {
      const xa = x[k], ya = y[k];
      const i = xa.findIndex((e, j) => e !== ya[j]);
      return `${k}[${i}]: ${JSON.stringify(xa[i])} vs ${JSON.stringify(ya[i])} (${xa.length} vs ${ya.length} rows)`;
    }
  }
  return null;
}

/** The first ms of the Reno day after the one `t` is in. */
function nextRenoDay(t) {
  const day0 = renoDayKey(t);
  let lo = t, hi = t + DAY + 3 * 3600_000;
  while (hi - lo > 1) { const mid = Math.floor((lo + hi) / 2); if (renoDayKey(mid) === day0) lo = mid; else hi = mid; }
  return hi;
}

/** YEAR alone (ECON never attached) down the same history: its holders (and its sessions and completions). */
async function shadowYear(history, prunes = []) {
  const { cap, steps } = asHistory(history);
  let clock = T0;
  const hub = makeHub(() => clock);
  const year = attachYear(hub, { YEAR_ENABLED: '1', NO_DAILY_CAP: cap }, { force: true, dbFile: ':memory:', campus, now: () => clock, classDurationMs: 0, classCooldownMs: 0 });
  const ys = year.store, db = ys.db;
  const ids = {};
  const live = (h) => { const r = h == null ? null : db.prepare('SELECT merged_into FROM holders WHERE id = ?').get(h); return !!r && r.merged_into == null; };
  let forgetDue = null, freshN = 0;
  // The guests ECON's completed attaches pruned (YEAR's prune, after the final commit), at the same steps.
  const pruneAt = new Map(prunes);
  const prune = (i) => {
    const gs = pruneAt.get(i);
    if (!gs) return;
    for (const g of gs) db.prepare('UPDATE holders SET last_seen = 0 WHERE id = ?').run(g);
    ys.pruneGuests(1);
  };
  try {
    for (const [i, s] of steps.entries()) {
      if (Number.isFinite(s.dt)) clock += s.dt;
      if (s.op === 'midnight') clock = nextRenoDay(clock) + (s.after || 0);
      if (((s.op === 'econ' && s.mode === 'on') || s.op === 'restart') && forgetDue) { ys.forgetAccount(forgetDue); forgetDue = null; }
      if (s.op === 'create') ids[s.who] = Number((isAccount(s.who) ? ys.account(pidOf(s.who)) : ys.createGuest(sha256(tokenOf(s.who)))).id);
      if (s.op === 'declare' && live(ids[s.who])) { ys.grantDeed(ids[s.who], 'q:diff-level', 5000, 0, clock); try { ys.declareDepartment(ids[s.who], s.dept, 5, clock); } catch { /* as the runner */ } }
      if (s.op === 'session' && live(ids[s.who])) { try { ys.recordCourseSession(ids[s.who], s.course, 0, clock); } catch { /* as the runner */ } }
      if (s.op === 'quest' && live(ids[s.who])) { try { ys.grantDeed(ids[s.who], 'q:' + courseById(s.course).questId, 0, 0, clock, { completeCourses: true }); } catch { /* as the runner */ } }
      if (s.op === 'merge' && live(ids[s.guest]) && live(ids[s.into])) { try { ys.mergeGuestToAccount(ids[s.guest], ids[s.into], clock); } catch { /* as the runner */ } }
      if (s.op === 'prune' && live(ids[s.guest])) { db.prepare('UPDATE holders SET last_seen = 0 WHERE id = ?').run(ids[s.guest]); ys.pruneGuests(1); }
      if (s.op === 'forget' && live(ids[s.who])) forgetDue = pidOf(s.who);
      // A sign-out makes a fresh guest, and a second one when the browser's guest token is not a live guest's.
      if (s.op === 'signout' && isAccount(s.who) && live(ids[s.who])) {
        ys.createGuest(sha256(`shadow fresh ${++freshN}`));
        if (!(s.to && !isAccount(s.to) && live(ids[s.to]))) ys.createGuest(sha256(`shadow fresh ${++freshN}`));
      }
      prune(i);
    }
    prune(steps.length);
    if (forgetDue) ys.forgetAccount(forgetDue);
    return yearFacts(db);
  } finally { year.close(); }
}

/** All variants of one history; -> a list of failures (empty when the history passes). */
export async function checkHistory(history, label, stats = null) {
  const fails = [];
  const groups = new Map();
  const runs = [];
  for (const v of VARIANTS) {
    let r;
    try { r = await runHistory(history, v); } catch (err) { fails.push(`${label} ${v.name}: threw ${err?.stack || err}`); continue; }
    runs.push([v, r]);
    if (stats) for (const [k, n] of Object.entries(r.stats)) stats[`${v.offline ? 'offline' : 'live'} ${k}`] = (stats[`${v.offline ? 'offline' : 'live'} ${k}`] || 0) + n;
    for (const p of r.problems) fails.push(`${label} ${v.name}: ${p}`);
    const g = groups.get(v.offline) || {};
    groups.set(v.offline, g);
    if (!g.ref) { g.ref = r; g.refName = v.name; continue; }
    // Within a group (live, or offline) every variant agrees after the final settle. Before it, a settle-first variant
    // may have settled a holder no hook touched in the reference, so 'pre' is compared within the same settle mode.
    if (v.settleFirst && !g.preRef) { g.preRef = r; g.preName = v.name; continue; }
    const refPre = v.settleFirst ? g.preRef : g.ref;
    for (const phase of ['pre', 'post']) {
      const base = phase === 'pre' ? refPre : g.ref;
      const baseName = phase === 'pre' && v.settleFirst ? g.preName : g.refName;
      if (!base[phase] || !r[phase]) { if (!!base[phase] !== !!r[phase]) fails.push(`${label} ${v.name}: ${phase} launched in one variant only`); continue; }
      const d = firstDiff(base[phase], r[phase]);
      if (d) fails.push(`${label} ${v.name} vs ${baseName} (${phase}): ${d}`);
    }
  }
  for (const g of groups.values()) {
    if (g.preRef && g.ref && g.ref.post && g.preRef.post) {
      const d = firstDiff(g.ref.post, g.preRef.post);
      if (d) fails.push(`${label} ${g.preName} vs ${g.refName} (post): ${d}`);
    }
  }
  // The replay is deterministic (G2): the first offline variant, run again, gives the same state.
  const off = runs.find(([v]) => v.offline);
  if (off) {
    try {
      const again = await runHistory(history, off[0]);
      for (const phase of ['pre', 'post']) {
        if (!off[1][phase] || !again[phase]) continue;
        const d = firstDiff(off[1][phase], again[phase], { tasks: true });
        if (d) fails.push(`${label} ${off[0].name} run twice (${phase}): ${d}`);
      }
    } catch (err) { fails.push(`${label} ${off[0].name} (again): threw ${err?.stack || err}`); }
  }
  // YEAR's holders are the history's: the same as YEAR alone. Its sessions and completions are not compared: with ECON
  // attached a course passes on books read, so they differ from YEAR alone by design (a tier-2 course
  // needs its prerequisite passed before its lessons count).
  try {
    const shadow = await shadowYear(history, runs[0]?.[1]?.prunes || []);
    if (shadow && runs.length) {
      if (stats) stats['shadow YEAR compared'] = (stats['shadow YEAR compared'] || 0) + 1;
      const d = firstDiff({ holders: shadow.holders }, { holders: runs[0][1].year.holders });
      if (d) fails.push(`${label}: YEAR with ECON differs from YEAR alone: ${d}`);
    }
  } catch (err) { fails.push(`${label} shadow YEAR: threw ${err?.stack || err}`); }
  return fails;
}

// ---- fixed seeds: known hard cases, written as histories ----

const sessions = (who, course, n, dt = 1) => Array.from({ length: n }, () => ({ op: 'session', who, course, dt }));
const advisingPair = () => Array.from({ length: 4 }, () => [{ op: 'session', who: 'A', course: 'cse-1', dt: DAY }, { op: 'session', who: 'A', course: 'math-1', dt: 0 }]).flat();

export const FIXED = {
  'switch': [
    { op: 'create', who: 'A' }, { op: 'econ', mode: 'on', gate: 0 }, { op: 'econ', mode: 'off' },
    { op: 'declare', who: 'A', dept: 'math' }, { op: 'econ', mode: 'on', gate: 0 }, { op: 'adjust', who: 'A', silver: 100 },
    { op: 'declare', who: 'A', dept: 'math' }, { op: 'declare', who: 'A', dept: 'cse' },
  ],
  'welcome': [
    { op: 'create', who: 'A' }, { op: 'create', who: 'G1' }, { op: 'declare', who: 'G1', dept: 'math' },
    { op: 'econ', mode: 'on', gate: 0 }, { op: 'merge', guest: 'G1', into: 'A' },
  ],
  'empty merge': [
    { op: 'create', who: 'A' }, { op: 'create', who: 'G1' }, { op: 'econ', mode: 'on', gate: 0 }, { op: 'econ', mode: 'off' },
    { op: 'quest', who: 'A', course: 'math-1' }, ...sessions('A', 'math-1', 4, DAY), { op: 'econ', mode: 'on', gate: 0 }, { op: 'merge', guest: 'G1', into: 'A' },
  ],
  'grandfather': [
    { op: 'create', who: 'G1' }, { op: 'econ', mode: 'on', gate: 0 }, { op: 'declare', who: 'G1', dept: 'math' },
    { op: 'session', who: 'G1', course: 'math-1', dt: DAY }, { op: 'fault' }, { op: 'restart', gate: 1 }, { op: 'heal' }, { op: 'restart', gate: 1 },
    { op: 'session', who: 'G1', course: 'math-1', dt: DAY },
  ],
  'enrol only': [
    { op: 'create', who: 'A' }, { op: 'create', who: 'G1' }, { op: 'create', who: 'G2' }, { op: 'econ', mode: 'on', gate: 0 },
    { op: 'declare', who: 'G2', dept: 'cse' }, { op: 'econ', mode: 'off' }, { op: 'declare', who: 'G1', dept: 'math' },
    { op: 'econ', mode: 'on', gate: 0 }, { op: 'enrol', who: 'G1', course: 'math-1' }, { op: 'econ', mode: 'off' },
    { op: 'quest', who: 'G1', course: 'math-1' }, ...sessions('G1', 'math-1', 4, DAY), { op: 'econ', mode: 'on', gate: 0 },
    { op: 'merge', guest: 'G1', into: 'A', dt: 60_000 }, { op: 'merge', guest: 'G2', into: 'A', dt: 60_000 },
  ],
  'held course': [
    { op: 'create', who: 'A' }, { op: 'create', who: 'G1' }, { op: 'econ', mode: 'on', gate: 0 },
    { op: 'declare', who: 'A', dept: 'math' }, { op: 'declare', who: 'G1', dept: 'math' },
    { op: 'quest', who: 'G1', course: 'math-1' }, ...sessions('G1', 'math-1', 4, DAY), { op: 'quest', who: 'A', course: 'math-1' },
    ...sessions('A', 'math-1', 3, DAY), { op: 'econ', mode: 'off' },
    { op: 'merge', guest: 'G1', into: 'A', dt: 60_000 }, { op: 'fault' }, { op: 'econ', mode: 'on', gate: 0 }, { op: 'session', who: 'A', course: 'math-1', dt: DAY },
    { op: 'heal' }, { op: 'retry' },
  ],
  'ceiling': [
    { op: 'create', who: 'A' }, { op: 'create', who: 'G1' }, { op: 'econ', mode: 'on', gate: 0 },
    { op: 'adjust', who: 'A', silver: 99_999_850 }, { op: 'adjust', who: 'G1', silver: 100 }, { op: 'merge', guest: 'G1', into: 'A' },
    { op: 'expect', who: 'A', silver: 100_000_000 },
  ],
  'inherited major': [
    { op: 'create', who: 'A' }, { op: 'create', who: 'G1' }, { op: 'create', who: 'G2' }, { op: 'econ', mode: 'on', gate: 0 },
    { op: 'adjust', who: 'G1', silver: 1 }, { op: 'declare', who: 'G2', dept: 'math' }, { op: 'merge', guest: 'G1', into: 'A' },
    { op: 'merge', guest: 'G2', into: 'A' }, { op: 'declare', who: 'A', dept: 'cse' },
  ],
  'carrying merge': [
    { op: 'create', who: 'A' }, { op: 'declare', who: 'A', dept: 'math' }, { op: 'create', who: 'G1' },
    { op: 'econ', mode: 'on', gate: 0 }, { op: 'declare', who: 'G1', dept: 'cse' }, { op: 'merge', guest: 'G1', into: 'A' },
  ],
  'dropped merge': [
    { op: 'create', who: 'A' }, { op: 'declare', who: 'A', dept: 'math' }, { op: 'create', who: 'G1' }, { op: 'create', who: 'G2' },
    { op: 'econ', mode: 'on', gate: 0 }, { op: 'adjust', who: 'G1', silver: 1 }, { op: 'merge', guest: 'G1', into: 'A' },
    { op: 'declare', who: 'G2', dept: 'cse' }, { op: 'merge', guest: 'G2', into: 'A' },
  ],
  'quest at merged_at': [
    { op: 'create', who: 'A' }, { op: 'create', who: 'G1' }, { op: 'econ', mode: 'on', gate: 0 },
    ...sessions('A', 'math-1', 4, 1), { op: 'econ', mode: 'off' }, { op: 'merge', guest: 'G1', into: 'A', dt: 10_000 },
    { op: 'fault' }, { op: 'econ', mode: 'on', gate: 0 }, { op: 'heal' }, { op: 'retry' },
    { op: 'quest', who: 'A', course: 'math-1', dt: 0 },
  ],
  'hello carry': [
    { op: 'create', who: 'A' }, { op: 'create', who: 'G1' }, { op: 'create', who: 'G2' }, { op: 'econ', mode: 'on', gate: 0 },
    { op: 'adjust', who: 'G1', silver: 1 }, { op: 'adjust', who: 'G2', silver: 400 }, { op: 'econ', mode: 'off' },
    { op: 'merge', guest: 'G2', into: 'A', dt: 1000 }, { op: 'fault' }, { op: 'econ', mode: 'on', gate: 0 }, { op: 'heal' }, { op: 'retry' },
    { op: 'merge', guest: 'G1', into: 'A', dt: 0 },
  ],
  'stale tasks': [
    { op: 'create', who: 'A' }, { op: 'econ', mode: 'on', gate: 0 }, { op: 'session', who: 'A', course: 'cse-1', dt: 0 },
    { op: 'session', who: 'A', course: 'math-1', dt: 0 }, { op: 'restart', gate: 1 }, { op: 'econ', mode: 'off' },
    { op: 'quest', who: 'A', course: 'cse-1', dt: 1 }, ...sessions('A', 'cse-1', 3, 1), ...sessions('A', 'math-1', 3, 1),
    { op: 'declare', who: 'A', dept: 'math' }, { op: 'econ', mode: 'on', gate: 1 },
  ],
  'live merge refill': [
    { op: 'create', who: 'A' }, { op: 'create', who: 'G1' }, { op: 'econ', mode: 'on', gate: 0 },
    { op: 'session', who: 'A', course: 'cse-1', dt: 0 }, { op: 'session', who: 'A', course: 'math-1', dt: 0 }, { op: 'restart', gate: 1 },
    { op: 'econ', mode: 'off' }, { op: 'declare', who: 'A', dept: 'math' }, { op: 'quest', who: 'A', course: 'cse-1', dt: 1 },
    ...sessions('A', 'cse-1', 3, 1), { op: 'quest', who: 'G1', course: 'math-1', dt: 1 }, ...sessions('G1', 'math-1', 3, 1),
    { op: 'econ', mode: 'on', gate: 1 }, { op: 'merge', guest: 'G1', into: 'A', dt: 1000 },
  ],
  // One advising quest completes cse-1 and math-1 (both grandfathered, a major declared with
  // ECON off); and the fourth session completing math-1. Cap on and off. A claim follows (it must pay nothing).
  ...Object.fromEntries(['0', '1'].flatMap((cap) => [
    [`two courses share advising (cap ${cap})`, { cap, steps: [
      { op: 'create', who: 'A' }, ...advisingPair(),
      { op: 'econ', mode: 'on', gate: 1 }, { op: 'econ', mode: 'off' }, { op: 'declare', who: 'A', dept: 'math' },
      { op: 'econ', mode: 'on', gate: 1 }, { op: 'quest', who: 'A', course: 'math-1', dt: 1 }, { op: 'claim', who: 'A' }] }],
    [`fourth session (cap ${cap})`, { cap, steps: [
      { op: 'create', who: 'A' }, { op: 'quest', who: 'A', course: 'math-1', dt: 0 }, ...sessions('A', 'math-1', 3, DAY),
      { op: 'econ', mode: 'on', gate: 1 }, { op: 'econ', mode: 'off' }, { op: 'declare', who: 'A', dept: 'math' },
      { op: 'econ', mode: 'on', gate: 1 }, { op: 'session', who: 'A', course: 'math-1', dt: DAY }, { op: 'claim', who: 'A' }] }],
  ])),
  // The advising quest with nres-1 still enrolled (the refill draws nres only), and with no welcome debt
  // (the account created after launch, its tab closed so nothing joins it before the quest).
  'advising with nres': [
    { op: 'create', who: 'A' }, { op: 'tab', who: 'A', open: false }, { op: 'session', who: 'A', course: 'nres-1', dt: 1 }, ...advisingPair(),
    { op: 'econ', mode: 'on', gate: 1 }, { op: 'econ', mode: 'off' }, { op: 'declare', who: 'A', dept: 'math' },
    { op: 'econ', mode: 'on', gate: 1 }, { op: 'quest', who: 'A', course: 'math-1', dt: 1 }, { op: 'claim', who: 'A' },
  ],
  'advising, no welcome debt': [
    { op: 'econ', mode: 'on', gate: 0 }, { op: 'create', who: 'A' }, { op: 'tab', who: 'A', open: false }, { op: 'econ', mode: 'off' }, ...advisingPair(),
    { op: 'econ', mode: 'on', gate: 1 }, { op: 'econ', mode: 'off' }, { op: 'declare', who: 'A', dept: 'math' },
    { op: 'econ', mode: 'on', gate: 1 }, { op: 'quest', who: 'A', course: 'math-1', dt: 1 }, { op: 'claim', who: 'A' },
  ],
  // A tab adopted at attach claims without econ_hello, with and without an earlier tab's hello.
  'adopted tab, earlier hello': [
    { op: 'create', who: 'G1' }, { op: 'session', who: 'G1', course: 'math-1', dt: 0 }, { op: 'tab', who: 'G1', open: false },
    { op: 'econ', mode: 'on', gate: 1 }, { op: 'tab', who: 'G1', open: true, hello: true }, { op: 'tab', who: 'G1', open: false }, { op: 'econ', mode: 'off' },
    { op: 'declare', who: 'G1', dept: 'math' }, { op: 'tab', who: 'G1', open: true }, { op: 'econ', mode: 'on', gate: 1 }, { op: 'claim', who: 'G1' },
  ],
  'adopted tab, no earlier hello': [
    { op: 'create', who: 'G1' }, { op: 'session', who: 'G1', course: 'math-1', dt: 0 }, { op: 'tab', who: 'G1', open: false },
    { op: 'econ', mode: 'on', gate: 1 }, { op: 'econ', mode: 'off' },
    { op: 'declare', who: 'G1', dept: 'math' }, { op: 'tab', who: 'G1', open: true }, { op: 'econ', mode: 'on', gate: 1 }, { op: 'claim', who: 'G1' },
  ],
  // Two-account trades once the seller has earned the market by real claims, then a buy from a locked seller.
  'market: earn, trade, locked seller': [
    { op: 'create', who: 'A' }, { op: 'create', who: 'B' }, { op: 'econ', mode: 'on', gate: 0 },
    { op: 'declare', who: 'A', dept: 'math' }, { op: 'declare', who: 'B', dept: 'cse' }, { op: 'enrol', who: 'A', course: 'math-1' },
    { op: 'wait', dt: 2 * DAY }, ...Array.from({ length: 10 }, () => ({ op: 'claim', who: 'A' })),
    { op: 'adjust', who: 'A', kind: 'book.math', qty: 3 }, { op: 'trade', seller: 'A', buyer: 'B', cancel: false },
    { op: 'trade', seller: 'A', buyer: 'B', cancel: true },
    { op: 'list', who: 'A' }, { op: 'tab', who: 'A', open: false }, { op: 'econ', mode: 'off' },
    { op: 'quest', who: 'A', course: 'math-1', dt: 1 }, ...sessions('A', 'math-1', 4, 17 * 3600_000), { op: 'econ', mode: 'on', gate: 0 },
    { op: 'buy', who: 'B', seller: 'A' },
  ],
  // Seed 31488 of the generator (cap 0), kept as written: a settle tops up only when a debt exists, so the claim
  // follows the tab's econ_hello; then a live merge, an ECON-off merge, a held boot, the heal and the retry.
  'seed 31488 (cap 0)': { cap: '0', steps: [
    { op: 'create', who: 'G1' }, { op: 'session', who: 'G1', course: 'cse-1', dt: 1 }, { op: 'create', who: 'G3' },
    { op: 'session', who: 'G1', course: 'math-2', dt: -60000 }, { op: 'econ', mode: 'on', gate: 0 },
    { op: 'session', who: 'G3', course: 'cse-1', dt: 60000 }, { op: 'declare', who: 'G3', dept: 'nres' },
    { op: 'session', who: 'G1', course: 'cse-1', dt: 0 }, { op: 'econ', mode: 'refused', gate: 1 },
    { op: 'quest', who: 'G1', course: 'cse-1', dt: 86400000 },
    { op: 'session', who: 'G3', course: 'cse-1', dt: 86400000 }, { op: 'fault' }, { op: 'econ', mode: 'on', gate: 1 },
    { op: 'econ', mode: 'off', gate: 0 }, { op: 'declare', who: 'G1', dept: 'math' },
    { op: 'econ', mode: 'on', gate: 0 }, { op: 'heal' }, { op: 'open', who: 'G3' }, { op: 'sell', who: 'G3' },
    { op: 'session', who: 'G3', course: 'cse-1', dt: 86400000 }, { op: 'adjust', who: 'G1', silver: 51 },
    { op: 'create', who: 'A' }, { op: 'claim', who: 'G1' }, { op: 'declare', who: 'G1', dept: 'nres' },
    { op: 'merge', guest: 'G1', dt: 60000, into: 'A' }, { op: 'session', who: 'A', course: 'nres-1', dt: 1 },
    { op: 'session', who: 'A', course: 'nres-1', dt: 1 }, { op: 'session', who: 'A', course: 'nres-1', dt: 1 },
    { op: 'session', who: 'A', course: 'nres-1', dt: 1 }, { op: 'econ', mode: 'off' },
    { op: 'merge', guest: 'G3', dt: 10000, into: 'A' }, { op: 'fault' }, { op: 'econ', mode: 'on', gate: 0 },
    { op: 'heal' }, { op: 'retry' }, { op: 'quest', who: 'A', course: 'nres-1', dt: 0 },
  ] },
  // Live sign-in binds the account before YEAR merges the guest. The account's course
  // (grandfathered, declared with ECON off, its tab closed) gets its 3 tasks at that join; the guest completed the same
  // course, so the merge drops the enrolment and the tasks stay (spec 4). The old oracle merged first and expected none.
  'sign-in binds first': [
    { op: 'create', who: 'A' }, { op: 'create', who: 'G1' }, ...sessions('A', 'math-1', 2, DAY),
    { op: 'quest', who: 'G1', course: 'math-1', dt: 1 }, ...sessions('G1', 'math-1', 4, DAY),
    { op: 'econ', mode: 'on', gate: 1 }, { op: 'econ', mode: 'off' }, { op: 'declare', who: 'A', dept: 'math' },
    { op: 'tab', who: 'A', open: false }, { op: 'econ', mode: 'on', gate: 1 }, { op: 'merge', guest: 'G1', into: 'A', dt: 1000 },
    { op: 'claim', who: 'A' },
  ],
  // The first boot is held (a fault in its launch step). Nothing is held before launch:
  // an account made and declared meanwhile is in the snapshot the retry takes (its welcome and starter), and no window.
  'first boot held': [
    { op: 'create', who: 'G1' }, { op: 'declare', who: 'G1', dept: 'math' }, { op: 'fault', table: 'econ_launch_starter' },
    { op: 'econ', mode: 'on', gate: 0 }, { op: 'create', who: 'A' }, { op: 'declare', who: 'A', dept: 'math' },
    { op: 'session', who: 'A', course: 'math-1', dt: 1000 }, { op: 'heal' }, { op: 'retry' },
    { op: 'enrol', who: 'A', course: 'math-1' }, { op: 'claim', who: 'A' },
  ],
  // J4: the grandfather pass fails on the gate's first attach after launch: held (a window, reason "launch: ..."), a
  // session YEAR counts meanwhile is under way at the retry, which grandfathers it.
  'gate-on fault after launch': [
    { op: 'create', who: 'A' }, { op: 'econ', mode: 'on', gate: 0 }, { op: 'session', who: 'A', course: 'math-1', dt: 1 },
    { op: 'fault', table: 'econ_grandfather' }, { op: 'restart', gate: 1 }, { op: 'session', who: 'A', course: 'cse-1', dt: 60_000 },
    { op: 'heal' }, { op: 'retry' }, { op: 'session', who: 'A', course: 'cse-1', dt: 60_000, via: 'socket' },
  ],
  // J4: the launch snapshot fails at its baseline rows (a completion before launch): not launched, no window; the retry
  // launches.
  'baseline fault at the first launch': [
    { op: 'create', who: 'A' }, { op: 'quest', who: 'A', course: 'math-1', dt: 0 }, ...sessions('A', 'math-1', 4, DAY),
    { op: 'fault', table: 'econ_course_baseline' }, { op: 'econ', mode: 'on', gate: 0 }, { op: 'session', who: 'A', course: 'math-2', dt: 1 },
    { op: 'heal' }, { op: 'retry' }, { op: 'declare', who: 'A', dept: 'math', via: 'socket' },
  ],
  // YEAR's socket frames (ADVISOR_ENABLED=1): a declaration beside the Advisor, books read into passes, class sessions
  // through the mini-game and the timed start using them, and the gate's refusal once they are gone.
  'YEAR socket frames and passes': [
    { op: 'create', who: 'A' }, { op: 'econ', mode: 'on', gate: 1 }, { op: 'declare', who: 'A', dept: 'math', via: 'socket' },
    { op: 'enrol', who: 'A', course: 'math-1' }, { op: 'adjust', who: 'A', kind: 'book.math', qty: 2 }, { op: 'read', who: 'A' },
    { op: 'read', who: 'A' }, { op: 'session', who: 'A', course: 'math-1', dt: 1, via: 'socket' },
    { op: 'session', who: 'A', course: 'math-1', dt: 1, via: 'timer' }, { op: 'session', who: 'A', course: 'math-1', dt: 1, via: 'socket' },
    { op: 'session', who: 'A', course: 'math-1', dt: 1 },
  ],
  // Two tabs of one holder at once, a sign-out (a frame in the middle), an account switch, the page-load sign-in.
  'two tabs, sign-out, switch, page load': [
    { op: 'create', who: 'A' }, { op: 'create', who: 'B' }, { op: 'create', who: 'G1' }, { op: 'create', who: 'G2' },
    { op: 'econ', mode: 'on', gate: 0 }, { op: 'declare', who: 'A', dept: 'math' }, { op: 'tab', who: 'A', open: true, second: true },
    { op: 'dup', who: 'A', kind: 'enrol', course: 'math-1' }, { op: 'dup', who: 'A', kind: 'hello' }, { op: 'dup', who: 'A', kind: 'claim' },
    { op: 'adjust', who: 'A', silver: 2000 }, { op: 'dup', who: 'A', kind: 'page' },
    { op: 'signout', who: 'A', to: 'G1', mid: true }, { op: 'switch', who: 'A', to: 'B', mid: true }, { op: 'signout', who: 'B', to: null },
    { op: 'adjust', who: 'G2', silver: 51 }, { op: 'merge', guest: 'G2', into: 'A', via: 'pageload' },
    { op: 'merge', guest: 'G1', into: 'B', mid: true, dt: 1000 },
  ],
  // MAX_SILVER: grants, a carried guest's Wolf Bucks and a page refund clamp at the ceiling; an admin grant over it is refused.
  'MAX_SILVER': [
    { op: 'create', who: 'A' }, { op: 'create', who: 'G1' }, { op: 'econ', mode: 'on', gate: 0 }, { op: 'declare', who: 'A', dept: 'math' },
    { op: 'enrol', who: 'A', course: 'math-1' }, { op: 'adjust', who: 'A', fill: 10 }, { op: 'claim', who: 'A' }, { op: 'claim', who: 'A' },
    { op: 'adjust', who: 'A', silver: 400 }, { op: 'adjust', who: 'A', silver: -5000 },
    { op: 'adjust', who: 'G1', silver: 2000 }, { op: 'page', who: 'G1' }, { op: 'adjust', who: 'G1', silver: 400 },
    { op: 'adjust', who: 'A', silver: -2000 }, { op: 'page', who: 'A' }, { op: 'adjust', who: 'A', fill: 100 },
    { op: 'merge', guest: 'G1', into: 'A', dt: 1000 },
    { op: 'quest', who: 'A', course: 'math-1', dt: 1 }, ...sessions('A', 'math-1', 4, DAY),
  ],
  // An account deleted in chat is forgotten by the start-up reconcile, its merged guest with it.
  'forget: reconcile': [
    { op: 'create', who: 'A' }, { op: 'create', who: 'B' }, { op: 'create', who: 'G1' }, { op: 'econ', mode: 'on', gate: 0 },
    { op: 'adjust', who: 'G1', silver: 51 }, { op: 'merge', guest: 'G1', into: 'B' }, { op: 'adjust', who: 'A', silver: 1 },
    { op: 'forget', who: 'B' }, { op: 'restart', gate: 0 },
  ],
  // Reads that fail at the attach. Before launch: econ_meta unreadable at the first boot (held, no
  // window, nothing written but the empty tables). After launch: sqlite_master unreadable (held at the schema check;
  // the window cannot be written), then econ_meta, then the launch step's own write (gate_on_at) with the gate turned
  // on. Every attach that does not complete writes nothing and tells no socket anything.
  'attach read and write faults': [
    { op: 'create', who: 'A' }, { op: 'create', who: 'G1' }, { op: 'declare', who: 'A', dept: 'math' },
    { op: 'fault', read: 'econ_meta' }, { op: 'econ', mode: 'on', gate: 0 }, { op: 'retry' }, { op: 'heal' }, { op: 'retry' },
    { op: 'enrol', who: 'A', course: 'math-1' }, { op: 'session', who: 'A', course: 'math-1', dt: 1 },
    { op: 'fault', read: 'sqlite_master' }, { op: 'restart', gate: 0 }, { op: 'session', who: 'A', course: 'math-1', dt: DAY }, { op: 'retry' },
    { op: 'heal' }, { op: 'retry' },
    { op: 'fault', read: 'econ_meta' }, { op: 'restart', gate: 0 }, { op: 'heal' }, { op: 'retry' },
    { op: 'fault', table: 'econ_meta' }, { op: 'restart', gate: 1 }, { op: 'session', who: 'A', course: 'math-1', dt: DAY }, { op: 'heal' },
    { op: 'retry' }, { op: 'claim', who: 'A' },
  ],
  // A join that fails at each entry: a new tab's binding then its first frame, a new tab's binding then
  // its first hello, a repeat hello, an account switch by year_hello and by YEAR's tick (read faults); a new guest's
  // first join (its wallet row) and a join owing an enrolment of a course completed with ECON off (write faults).
  'join faults at every entry': [
    { op: 'create', who: 'A' }, { op: 'create', who: 'B' }, { op: 'create', who: 'G1' }, { op: 'econ', mode: 'on', gate: 0 },
    { op: 'declare', who: 'A', dept: 'math' }, { op: 'enrol', who: 'A', course: 'math-1' }, { op: 'adjust', who: 'A', silver: 2000 },
    { op: 'jfault', who: 'A', entry: 'bind', kind: 'read', then: 'frame' },
    { op: 'jfault', who: 'G1', entry: 'bind', kind: 'read', then: 'hello' },
    { op: 'jfault', who: 'A', entry: 'hello', kind: 'read' },
    { op: 'jfault', who: 'A', entry: 'switch', kind: 'read' },
    { op: 'jfault', who: 'B', entry: 'switch', kind: 'read', tick: true },
    { op: 'create', who: 'G2', noTab: true }, { op: 'jfault', who: 'G2', entry: 'bind', kind: 'write', then: 'frame' },
    { op: 'declare', who: 'B', dept: 'cse' }, { op: 'enrol', who: 'B', course: 'cse-1' }, { op: 'tab', who: 'B', open: false },
    { op: 'tab', who: 'B', open: false }, { op: 'econ', mode: 'off' }, ...sessions('B', 'cse-1', 4, DAY), { op: 'quest', who: 'B', course: 'cse-1', dt: 1 },
    { op: 'econ', mode: 'on', gate: 0 }, { op: 'jfault', who: 'A', entry: 'switch', kind: 'write', tick: true },
    { op: 'page', who: 'B' }, { op: 'claim', who: 'B' },
  ],
  // A listing of two books, one bought; the other is due while ECON is held at the launch
  // step, the last one (no expiry before an attach completes), and the retry's first sweep expires it; a buy then is
  // refused. The same held at the schema check. Then a listing of two
  // bought to the last book, and one of two cancelled after a partial buy, and one expired by the sweep.
  'listings: partial, multi-quantity, expiring': [
    { op: 'create', who: 'A' }, { op: 'create', who: 'B' }, { op: 'econ', mode: 'on', gate: 0 }, { op: 'declare', who: 'A', dept: 'math' },
    { op: 'declare', who: 'B', dept: 'cse' }, { op: 'enrol', who: 'A', course: 'math-1' }, { op: 'wait', dt: 2 * DAY },
    ...Array.from({ length: 10 }, () => ({ op: 'claim', who: 'A' })),
    { op: 'adjust', who: 'A', kind: 'book.math', qty: 8 }, { op: 'adjust', who: 'B', silver: 1000 },
    { op: 'list', who: 'A', qty: 2 }, { op: 'buy', who: 'B', seller: 'A', bq: 1, keep: true }, { op: 'wait', dt: MARKET.expiryMs },
    { op: 'fault', table: 'econ_meta' }, { op: 'restart', gate: 1 }, { op: 'sweep' }, { op: 'heal' }, { op: 'retry' },
    { op: 'buy', who: 'B', seller: 'A', bq: 1 },
    { op: 'list', who: 'A', qty: 1 }, { op: 'wait', dt: MARKET.expiryMs }, { op: 'fault', read: 'sqlite_master' }, { op: 'restart', gate: 1 },
    { op: 'heal' }, { op: 'retry' }, { op: 'buy', who: 'B', seller: 'A', bq: 1 },
    { op: 'list', who: 'A', qty: 2 }, { op: 'buy', who: 'B', seller: 'A', bq: 1, keep: true }, { op: 'buy', who: 'B', seller: 'A', bq: 1 },
    { op: 'list', who: 'A', qty: 2 }, { op: 'buy', who: 'B', seller: 'A', bq: 1, keep: true }, { op: 'buy', who: 'B', seller: 'A', cancel: true },
    { op: 'list', who: 'A', qty: 1 }, { op: 'wait', dt: MARKET.expiryMs }, { op: 'sweep' }, { op: 'buy', who: 'B', seller: 'A', bq: 1 },
  ],
  // Six books sold at Joe's counter, then the tab stays there across Reno midnight (also
  // into a new week); a second tab whose join failed hears nothing.
  'at Joe\'s across Reno midnight': [
    { op: 'create', who: 'A' }, { op: 'create', who: 'B' }, { op: 'econ', mode: 'on', gate: 0 }, { op: 'declare', who: 'A', dept: 'math' },
    { op: 'adjust', who: 'A', kind: 'book.math', qty: 6 }, ...Array.from({ length: 6 }, () => ({ op: 'sell', who: 'A' })),
    { op: 'midnight', who: 'A' }, { op: 'midnight', who: 'A', after: 500 }, { op: 'midnight', who: 'B', after: 60_000 },
    ...Array.from({ length: 7 }, () => ({ op: 'midnight', who: 'A' })),
    { op: 'jfault', who: 'B', entry: 'hello', kind: 'nth', nth: 1, others: true }, { op: 'jfault', who: 'B', entry: 'bind', kind: 'nth', nth: 3, others: true },
    { op: 'jfault', who: 'A', entry: 'hello', kind: 'nth', nth: 6 }, { op: 'jfault', who: 'A', entry: 'hello', kind: 'nth', nth: 14, others: true },
    { op: 'jfault', who: 'A', entry: 'hello', kind: 'nth', nth: 24 }, { op: 'jfault', who: 'A', entry: 'bind', kind: 'nth', nth: 9, others: true },
    ...[30, 34, 38, 42, 46, 50, 60, 80].map((nth) => ({ op: 'jfault', who: 'A', entry: 'hello', kind: 'nth', nth })),
  ],
  // YEAR's guest prune runs only after an attach's final commit. A differential history, verbatim:
  // a guest unseen past the TTL at a held attach keeps its rows; the retry that completes prunes it, after its commit.
  'a stale guest at a held attach': [
    { op: 'create', who: 'A' }, { op: 'create', who: 'G1' }, { op: 'econ', mode: 'on', gate: 0 },
    { op: 'adjust', who: 'G1', silver: 100 }, { op: 'tab', who: 'G1', open: false }, { op: 'wait', dt: 61 * DAY },
    { op: 'fault', table: 'econ_meta' }, { op: 'restart', gate: 1 }, { op: 'heal' }, { op: 'retry' },
  ],
  // The clock jumps past the TTL, an attach holds, the clock comes back before the retry: the guest, its
  // Wolf Bucks and its books stay (nothing was pruned while held, and it is not stale at the retry).
  'a clock jump at a held attach, corrected before the retry': [
    { op: 'create', who: 'A' }, { op: 'create', who: 'G1' }, { op: 'econ', mode: 'on', gate: 0 },
    { op: 'adjust', who: 'G1', silver: 500 }, { op: 'adjust', who: 'G1', kind: 'book.math', qty: 2 }, { op: 'session', who: 'A', course: 'math-1' },
    { op: 'tab', who: 'G1', open: false }, { op: 'econ', mode: 'off' }, { op: 'wait', dt: 61 * DAY },
    { op: 'fault', table: 'econ_meta' }, { op: 'econ', mode: 'on', gate: 1 }, { op: 'heal' }, { op: 'wait', dt: -60 * DAY },
    { op: 'retry' }, { op: 'adjust', who: 'G1', silver: 1 },
  ],
  // The guest crosses the TTL between two held attempts; the second held one keeps it; the one that
  // completes prunes it (through ECON's forget, after its commit).
  'a guest crosses the TTL between two held attempts': [
    { op: 'create', who: 'A' }, { op: 'create', who: 'G1' }, { op: 'econ', mode: 'on', gate: 0 }, { op: 'declare', who: 'G1', dept: 'math' },
    { op: 'tab', who: 'G1', open: false }, { op: 'econ', mode: 'off' }, { op: 'wait', dt: 60 * DAY - 30_000 },
    { op: 'fault', table: 'econ_meta' }, { op: 'econ', mode: 'on', gate: 1 }, { op: 'wait', dt: 60_000 }, { op: 'retry' },
    { op: 'heal' }, { op: 'retry' },
  ],
  // A claim, the clock set back a minute, a second claim: task_too_soon with the capped retryMs, then the claim at the
  // real due time (spec D1). Fixed, so every run reaches it (the generator reaches it only by chance).
  'a claim too soon after a clock setback': [
    { op: 'create', who: 'A' }, { op: 'declare', who: 'A', dept: 'math' }, { op: 'econ', mode: 'on', gate: 0 },
    { op: 'enrol', who: 'A', course: 'math-1' }, { op: 'claim', who: 'A' }, { op: 'wait', dt: -60_000 }, { op: 'claim', who: 'A' }, { op: 'claim', who: 'A' },
  ],
  // Books that pass courses: three lessons before ECON's first attach count 15 books (the launch pass),
  // five more reads complete math-1 (paid once), and the next book counts for math-2, now unlocked.
  'books: launch pass, then reads complete a course': [
    { op: 'create', who: 'G1' }, ...sessions('G1', 'math-1', 3, DAY), { op: 'econ', mode: 'on', gate: 0 },
    { op: 'adjust', who: 'G1', kind: 'book.math', qty: 6 }, ...Array.from({ length: 6 }, () => ({ op: 'read', who: 'G1' })),
  ],
  // An undeclared guest's lesson gives bound books; the guest's and the account's reads add up at the merge to 20:
  // a new completion on the account, paid once. A guest that passed a course itself brings it passed (its reward
  // travels with the carry).
  'books: a merge sums books, and a passed course arrives passed': [
    { op: 'create', who: 'A' }, { op: 'create', who: 'B' }, { op: 'create', who: 'G1' }, { op: 'create', who: 'G2' },
    { op: 'econ', mode: 'on', gate: 0 }, { op: 'declare', who: 'A', dept: 'math' }, { op: 'enrol', who: 'A', course: 'math-1' },
    { op: 'adjust', who: 'A', kind: 'book.math', qty: 9 }, ...Array.from({ length: 9 }, () => ({ op: 'read', who: 'A' })),
    { op: 'session', who: 'G1', course: 'math-1', dt: DAY }, { op: 'adjust', who: 'G1', kind: 'book.math', qty: 8 },
    ...Array.from({ length: 11 }, () => ({ op: 'read', who: 'G1' })), { op: 'merge', guest: 'G1', into: 'A' },
    { op: 'adjust', who: 'G2', kind: 'book.cse', qty: 20 }, ...Array.from({ length: 20 }, () => ({ op: 'read', who: 'G2' })),
    { op: 'merge', guest: 'G2', into: 'B' },
  ],
  // The books rule, then the legacy ticket mode (two reads give two class passes, no progress), then the books rule
  // again: one pass fills math-1 from 18 to 20 (it passes, paid once), the other comes back as a bound book; another
  // attach converts nothing.
  'books: passes read in the legacy ticket mode are converted at the next attach without it': [
    { op: 'create', who: 'A' }, { op: 'econ', mode: 'on', gate: 0 }, { op: 'declare', who: 'A', dept: 'math' },
    { op: 'enrol', who: 'A', course: 'math-1' }, { op: 'adjust', who: 'A', kind: 'book.math', qty: 18 },
    ...Array.from({ length: 18 }, () => ({ op: 'read', who: 'A' })), { op: 'restart', gate: 1 },
    { op: 'adjust', who: 'A', kind: 'book.math', qty: 2 }, { op: 'read', who: 'A' }, { op: 'read', who: 'A' },
    { op: 'restart', gate: 0 }, { op: 'restart', gate: 0 },
  ],
  // A declared player's lesson for a course off the plan enrols it (its tasks top up); with a full plan (4 courses) the
  // lesson still counts and gives its books, nothing is enrolled, and its book has no course.
  'books: a lesson puts its course on the plan, unless the plan is full': [
    { op: 'create', who: 'A' }, { op: 'create', who: 'B' }, { op: 'econ', mode: 'on', gate: 0 },
    { op: 'declare', who: 'A', dept: 'math' }, { op: 'session', who: 'A', course: 'math-1', dt: DAY }, { op: 'read', who: 'A' },
    { op: 'declare', who: 'B', dept: 'math' }, { op: 'enrol', who: 'B', course: 'cse-1' }, { op: 'enrol', who: 'B', course: 'nres-1' },
    { op: 'enrol', who: 'B', course: 'econ-1' }, { op: 'enrol', who: 'B', course: 'english-1' },
    { op: 'session', who: 'B', course: 'math-1', dt: DAY }, { op: 'read', who: 'B' },
  ],
};

/** Seeds from..to (inclusive): -> { fails, steps, stats } (stops collecting after 20 failures). */
export async function checkSeeds(from, to) {
  const fails = [];
  const stats = {};
  let steps = 0;
  for (let seed = from; seed <= to && fails.length < 20; seed++) {
    const h = generate(seed);
    steps += h.steps.length;
    stats[`cap ${h.cap} histories`] = (stats[`cap ${h.cap} histories`] || 0) + 1;
    fails.push(...await checkHistory(h, `seed ${seed} (cap ${h.cap})`, stats));
  }
  return { fails, steps, stats };
}

if (!isMainThread && workerData?.diffSlice) {
  const { from, to } = workerData.diffSlice;
  checkSeeds(from, to).then((r) => parentPort.postMessage(r));
}
