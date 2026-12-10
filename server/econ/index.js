// ECON server module (design: docs/designs/econ-books-market.md sections 2, 4, 5, 6, 9, 10, 12).
// Attaches after YEAR: intercepts econ_* frames the way YEAR intercepts year_* (conn.onMsg wrapper, max 512 bytes; 2048 for econ_mkt_query),
// answers with econ_result + econ_state, registers the YEAR hooks (session gate, in-transaction store hooks), runs the
// study-task arrival tick, the start-up grandfather pass and reconciles, and an hourly invariant check.
// Off unless ECON_ENABLED=1 (and YEAR attached); the book gate only with ECON_BOOK_GATE=1. The market (
// server/econ/market.js) only with ECON_MARKET=1 or readonly; unset, econ_mkt_* answers bad_args as before.
//
// Every mutating message carries `req` and runs through store.withRequest(holderId, req, fn): fn reads and checks
// (footCheck, canStudy, the Joe, enrolment rules) and calls only *InTx store functions, so a replay of a committed req
// returns the stored result without re-checking, and a refusal stores nothing (the client may retry the same req).
import { MAX_FRAME_BYTES } from '../../shared/protocol.js';
import { courseById, renoDayKey } from '../../shared/academics.js';
import {
  BOOKS_PER_COURSE, COUNTER, NEVADAFIT_QUEST_ID, OWNER_ANSWERS, TASK_REWARD, atMarketPlace, computeNeed, itemById, renoWeekKey, storeRack,
  taskById, validReq, wearItems,
} from '../../shared/econ.js';
import { bool, isPlayFirstOn } from '../core/config.js';
import { Bucket } from '../core/ratelimit.js';
import { EconSchemaError, openEconStore } from './store.js';
import { attachMarket } from './market.js';
import { attachWardrobe } from '../wardrobe/index.js'; // WARDROBE: the season's stall and look.acc
import { UNR_CHEST_ID, isUnrWear } from '../../shared/econ-unr.js';
import { ERRAND_REQ_PREFIX, validErrandReq } from '../../shared/prof-errands.js'; // PROF_ERRANDS (server/errands)
import { QF_REQ_PREFIX, validQuadFunReq } from '../../shared/quadfun.js'; // QUAD_FUN: request ids of server/quadfun
import { booksToPass, firstClassCfg } from '../../shared/first-class.js'; // FIRST_CLASS (docs/designs/first-class.md)

const WS_OPEN = 1;
const MAX_FRAME = 512;
// Market browse frames can carry up to MARKET.maxKinds (60) exact item ids; stays below MAX_FRAME_BYTES (4096).
const MAX_QUERY_FRAME = 2048;
const ECON_RE = /"t"\s*:\s*"econ_|\\u[0-9a-f]{4}/i;
/** A frame that names an econ_ type literally: answered bad_args by ECON even when it is not valid JSON. */
const ECON_LITERAL_RE = /^\s*\{[\s\S]*"t"\s*:\s*"econ_/;
const ACTION_RATE = 6;
const ACTION_BURST = 12;
const TICK_EVERY_MS = 1000;
const HOURLY_MS = 3_600_000;
// While an ECON-off merge cannot be replayed, ECON stays off and retries the whole attach this often.
const HELD_RETRY_MS = 60_000;

/** Thrown by the attach when an ECON-off merge could not be replayed: ECON stays off, held. */
class EconHeldError extends Error {
  constructor(r) {
    super(r.guestId != null
      ? `ECON held: the merge of guest ${r.guestId} into ${r.accountId} could not be replayed: ${r.error}`
      : `ECON held: the attach failed at ${r.step || 'attach'}: ${r.error}`);
    this.guestId = r.guestId ?? null;
    this.accountId = r.accountId ?? null;
    this.replayed = r.replayed ?? 0;
    this.reason = r.error;
    this.step = r.step || (r.guestId != null ? 'replay' : 'attach');
  }
}
/** Listing expiry when the market module is off (ECON_MARKET unset): same 60 s as the market's sweep (spec 7.2). */
const EXPIRY_EVERY_MS = 60_000;
const JOE_R = 40;
/** The campus place ECON names to YEAR's footCheck (no distance limit) for the on-foot rule at the Market board. */
const MARKET_FOOT_ANCHOR = 'The Quad';
// Stored-result fields kept for the server's own after-commit steps, never sent: ledgerId, and deedKey (the task bonus
// XP deed fixed at the first commit, granted exactly again on a replay).
const RESULT_DROP = new Set(['ledgerId', 'deedKey']);

// First entry of each creator palette (src/avatar/index.js LOOK_OPTIONS / DEFAULT_LOOK). The server cannot import
// client code; once the palette moves into shared/, this copy goes. Used when unwear has no snapshot.
export const DEFAULT_WEAR_COLOR = Object.freeze({
  top: 0x003366,    // LOOK_OPTIONS.top[0] = PALETTE.unrBlue (DEFAULT_LOOK.top)
  bottom: 0x2b394a, // LOOK_OPTIONS.bottom[0] (DEFAULT_LOOK.bottom)
  shoes: 0xebe8e0,  // LOOK_OPTIONS.shoes[0] (DEFAULT_LOOK.shoes)
});
const WEAR_COLORS = (() => {
  const m = new Map();
  for (const it of wearItems()) {
    if (!m.has(it.wearSlot)) m.set(it.wearSlot, new Set());
    m.get(it.wearSlot).add(it.color);
  }
  return m;
})();

export function isEconEnabled(env = process.env) {
  return bool(env?.ECON_ENABLED, false);
}

export function isBookGateOn(env = process.env) {
  return bool(env?.ECON_BOOK_GATE, false);
}

export function isUnrChestEnabled(env = process.env) {
  return bool(env?.UNR_CHEST, false);
}

/** FIRST_CLASS=1 asked for (default off). In force only with the books rule: attachEcon ignores it under ECON_BOOK_GATE=1. */
export function isFirstClassEnabled(env = process.env) {
  return bool(env?.FIRST_CLASS, false);
}

const unusable = (c) => !c || c.closing || c.closed || c.ws?.readyState !== WS_OPEN;
const fail = (code, extra) => (extra ? { ok: false, code, ...extra } : { ok: false, code });
const reqOf = (msg) => (typeof msg?.req === 'string' && msg.req.length <= 32 ? msg.req : null);

/**
 * attachEcon(hub, env, { year, now, rng }) -> api | null.
 * api: { store, stats, close(), marketReadonly } (also hub.econ).
 */
export function attachEcon(hub, env = process.env, opts = {}) {
  const year = opts.year || hub.year;
  if (!year || (!opts.force && !isEconEnabled(env))) return null;
  // A held ECON (below) is replaced by this attach: its retry timer stops first.
  try { hub.econHeld?.stop?.(); } catch { /* ignore */ }
  const r = attachOnce(hub, env, opts, year);
  if (r.api) return r.api;
  if (r.held) hub.econHeld = holdEcon(hub, env, opts, year, r.held);
  return null;
}

/**
 * One attach attempt, under one error boundary. ECON never stops the server (spec 10): any error while
 * attaching (the schema check's reads, listing the pending merges, a replay, the hook install, anything after) undoes
 * every registration made so far (YEAR hooks, the refill step, holder listener, market timer, hourly timer, join and
 * tick handlers) and leaves ECON held: off exactly as if unset, with the 60 s retry. The one exception is a database
 * ECON refuses (EconSchemaError: not ECON's released schema, spec 10), which only an operator can change: refused, no
 * retry. -> { api } | { held: EconHeldError } | { refused: EconSchemaError }
 */
function attachOnce(hub, env, opts, year) {
  const undo = [];
  const at = { step: 'schema' };
  try {
    return { api: attachEconOn(hub, env, opts, year, undo, at) };
  } catch (err) {
    for (const fn of undo.reverse()) { try { fn(); } catch { /* keep undoing */ } }
    if (err instanceof EconSchemaError) {
      try { hub.log?.('econ_schema_refused', { found: err.found, expected: err.expected, msg: err.message }); } catch { /* ignore */ }
      return { refused: err };
    }
    const held = err instanceof EconHeldError ? err : new EconHeldError({ step: at.step, error: String(err?.message || err) });
    try { hub.log?.('econ_held', { step: held.step, guest: held.guestId, account: held.accountId, replayed: held.replayed, err: held.reason }); } catch { /* ignore */ }
    return { held };
  }
}

/**
 * ECON is on only with zero pending merges. When an ECON-off merge cannot be replayed at attach, ECON
 * stays off for this process exactly as with ECON_ENABLED unset (no YEAR hook, no frame, no market): YEAR behaves as
 * on main, and what happens meanwhile is unpaid (sessions in the held window and completions are listed by `econ
 * report`; the window is kept in econ_meta when it can be written). A timer retries the whole attach (the same path
 * as boot, including the replay, the open sockets and the market's boot hold); the first clean one attaches and the
 * timer stops. hub.econHeld = { since, attempts, guestId, accountId, reason, retry() -> api | null, stop() }.
 */
function holdEcon(hub, env, opts, year, err) {
  const clock = opts.now || (() => hub.now());
  const retryMs = Number.isFinite(opts.heldRetryMs) && opts.heldRetryMs > 0 ? opts.heldRetryMs : HELD_RETRY_MS;
  const since = clock();
  heldMark(year, 'open', since, heldReason(err));
  let timer = null;
  const held = {
    since, attempts: 0, guestId: err.guestId, accountId: err.accountId, reason: err.reason, step: err.step,
    retry() {
      if (hub.econHeld !== held) return hub.econ || null;
      held.attempts++;
      const r = attachOnce(hub, env, opts, year);
      if (r.held) {
        held.guestId = r.held.guestId; held.accountId = r.held.accountId; held.reason = r.held.reason; held.step = r.held.step;
        return null;
      }
      if (r.refused) { held.stop(); return null; } // a refused database: only an operator can change it
      held.stop();
      return r.api || null;
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
      if (hub.econHeld === held) hub.econHeld = null;
    },
  };
  timer = setInterval(() => { try { held.retry(); } catch { /* the next tick retries */ } }, retryMs);
  timer.unref?.();
  return held;
}

/** What held ECON, in words, for the report's held window: the attach step, the merge it replayed, the error. */
function heldReason(err) {
  const merge = err?.guestId != null ? ` (replaying guest ${err.guestId} into account ${err.accountId})` : '';
  return `${err?.step || 'attach'}${merge}: ${String(err?.reason || 'unknown').slice(0, 200)}`;
}

/**
 * The held window in econ_meta, best effort. Only after ECON has launched (before the
 * first attach that completes nothing is held: the launch snapshot covers that time); `econ_held_since`
 * ({at, reason}: when ECON was first held and why) while held; at the attach that ends it, the window {from, to,
 * reason} joins `econ_held_windows` (the last 50, JSON) for `econ report`. The report lists the windows only; what was
 * unpaid in them is the operator's to judge (spec 10). A write that fails is skipped.
 */
function heldMark(year, what, at, reason = null) {
  try {
    const db = year.store.db;
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'econ_meta'").get()) return;
    if (!db.prepare("SELECT 1 FROM econ_meta WHERE k = 'econ_launch_at'").get()) return;
    if (what === 'open') {
      db.prepare("INSERT OR IGNORE INTO econ_meta (k, v) VALUES ('econ_held_since', ?)").run(JSON.stringify({ at, reason }));
      return;
    }
    const since = db.prepare("SELECT v FROM econ_meta WHERE k = 'econ_held_since'").get();
    if (!since) return;
    let open = null;
    try { open = JSON.parse(since.v); } catch { open = null; }
    const prev = db.prepare("SELECT v FROM econ_meta WHERE k = 'econ_held_windows'").get();
    let list = [];
    try { list = JSON.parse(prev?.v || '[]'); } catch { list = []; }
    if (!Array.isArray(list)) list = [];
    if (open && Number.isSafeInteger(Number(open.at))) list.push({ from: Number(open.at), to: at, reason: typeof open.reason === 'string' ? open.reason : null });
    year.store.tx(() => {
      db.prepare("INSERT OR REPLACE INTO econ_meta (k, v) VALUES ('econ_held_windows', ?)").run(JSON.stringify(list.slice(-50)));
      db.prepare("DELETE FROM econ_meta WHERE k = 'econ_held_since'").run();
    });
  } catch { /* best effort */ }
}

function attachEconOn(hub, env, opts, year, undo, at = {}) {
  const now = opts.now || (() => hub.now());
  const bookGate = isBookGateOn(env);
  const unrChestOn = isUnrChestEnabled(env);
  // FIRST_CLASS: the one source of truth for the switch (YEAR learns it from the hooks below, never from env).
  const firstClassAsked = isFirstClassEnabled(env);
  const firstClassOn = firstClassAsked && !bookGate;
  const yearStore = year.store;
  const catalogOpts = typeof yearStore.credits120 === 'boolean' ? { credits120: yearStore.credits120 } : undefined;
  const lookupCourse = (id) => courseById(id, catalogOpts);
  // ECON tables that are not the released schema (a pre-release build's, spec 10) throw EconSchemaError here, before
  // anything is registered or written: attachEcon logs econ_schema_refused and YEAR runs as with ECON off.
  at.step = 'schema';
  // Not launched here; the launch snapshot commits with the grandfather pass, last (below).
  const store = openEconStore({ yearStore, now, launch: false, ...(opts.rng ? { rng: opts.rng } : {}), ...(firstClassOn ? { firstClass: true } : {}) });
  undo.push(() => store.detach());
  // Every merge YEAR made while ECON was off is replayed first, in YEAR's order (merged_at, then guest
  // id), before any hook, frame or timer exists. One that fails holds ECON off (EconHeldError): nothing below runs.
  // Listing them is inside the same boundary: a read that fails holds ECON too.
  at.step = 'replay';
  const replay = store.replayPendingMerges();
  if (!replay.ok) throw new EconHeldError(replay);
  if (replay.replayed) hub.log?.('econ_merge_replay', { replayed: replay.replayed });

  const conns = new Map();   // conn.id -> { conn, holderId, wrapped, atJoe, rev }
  const holders = new Map(); // holderId -> { bucket } (the shared per-holder rate limit)
  const dirty = new Set();   // holders changed inside a YEAR transaction (pushed after it)
  let lastExpiryAt = -Infinity;
  let present = new Set();   // holders with a live connection at the last tick (a holder that drops out loses arrivals)
  let closed = false;
  // A failed attach (attachEcon's undo, run in reverse, so this runs last) leaves ECON closed and every socket it
  // wrapped back on its own handler: no econ frame is answered afterwards.
  undo.push(() => { closed = true; unwrapAll(); });
  let flushQueued = false;
  let lastTickAt = -Infinity;
  let petHooks = null; // PETS (server/pets): optional in-tx hooks registered via api.setPetHooks
  let quadfunHooks = null; // QUAD_FUN (server/quadfun): optional in-tx hooks registered via api.setQuadFunHooks
  let golemHooks = null; // SNOW GOLEM (server/golem): its own merge / forget hooks, via api.setGolemHooks
  // Market (market.js): null unless ECON_MARKET is 1 or readonly. Its deps are hoisted functions of this closure.
  const market = attachMarket({
    env, store, yearStore, year, hub, now, log: (ev, data) => log(ev, data), send: (c, o) => send(c, o),
    canStudy: (c) => canStudy(c), atMarket: (c) => atMarket(c), pushState: (h) => pushState(h), holderOf: (c) => holderOf(c),
    joinedTo: (c, h) => joinedTo(c, h),
    relookHolder: (h) => relookHolder(h),
    takeAction: (h, t) => holderRt(h).bucket.take(t),
    broadcastCfg: () => broadcastCfg(),
    econApi: () => api, chatStore: () => opts.chatStore || hub.chat?._internals?.store || null,
  });
  // WARDROBE (server/wardrobe, WARDROBE_ENABLED=1): the season's stall (econ_wd_buy) and look.acc. Its deps are
  // hoisted functions of this closure, like the market's.
  const wardrobe = attachWardrobe({
    env, hub, store, year, log: (ev, data) => log(ev, data), act: (...a) => act(...a), fail,
  });

  const stats = {
    frames: 0,
    staleHolder: 0,
    results: 0,
    rejected: 0,
    rate: 0,
    states: 0,
    tasksClaimed: 0,
    chestsOpened: 0,
    booksRead: 0,
    passesUsed: 0,
    sessionChests: 0,
    lessonBooks: 0,
    coursesByBooks: 0,
    hookErrors: 0,
    lessonEnrols: 0,
    settled: 0,
    locked: 0,
    invariantProblems: 0,
  };

  const log = (ev, data) => { try { hub.log?.(ev, data); } catch { /* ignore */ } };

  function send(conn, obj) {
    if (unusable(conn)) return false;
    // One socket's failed send is that socket's alone: logged, never thrown into the caller, so it never
    // undoes an attach, a commit's pushes to other tabs, or a sweep.
    try { return hub.send(conn, obj); } catch (err) {
      log('econ_err', { where: 'send', id: conn.id, t: obj?.t, err: String(err?.message || err) });
      return false;
    }
  }

  // Same rule as YEAR's canStudy (server/year/index.js): with no auth module, STUDENT_GATE=1 makes everyone a visitor.
  const studentGateEnv = bool(env?.STUDENT_GATE, false);
  function canStudy(conn) {
    if (!hub.auth?.canStudy) return !studentGateEnv;
    try { return !!hub.auth.canStudy(conn); } catch { return false; } // fail closed: a broken check is a visitor
  }

  // PLAY_FIRST (docs/designs/play-first.md, PLAY_FIRST=1 with STUDENT_GATE=1): a visitor's guest holder is paid the first
  // chapter's reward and keeps it for the account. It may look at its Bag and handle what it already holds (arrange,
  // wear or use, take off, throw away, close the Bag's guide: none of these moves Wolf Bucks, and each keeps its own
  // visitor checks). Every other economy frame, also one added later, waits for the account and is answered `visitor`:
  // the store, the counter, pages, the wardrobe stall, courses and tasks, claims, the Quad attractions, pets. So a
  // guest's Wolf Bucks reach an account only as Wolf Bucks, by the merge's rules, never as prizes, buffs or tips. The
  // market keeps its own account check above this one. Off: nothing here refuses anything (as before).
  const playFirstOn = opts.playFirst != null ? !!opts.playFirst : isPlayFirstOn(env);
  const VISITOR_FRAMES = new Set(['econ_hello', 'econ_move', 'econ_sort', 'econ_use', 'econ_unwear', 'econ_destroy', 'econ_guide_done']);
  function visitorLocked(conn, holderId) {
    if (!playFirstOn || canStudy(conn)) return false;
    try { return store.holderIdentity(holderId)?.kind !== 'account'; } catch { return true; } // fail closed
  }

  /** Live UNR-verified account check (fail closed: no auth module or a broken check is never UNR-verified). */
  function isUnrConn(conn) {
    if (!conn || typeof hub.auth?.isUnr !== 'function') return false;
    try { return hub.auth.isUnr(conn) === true; } catch { return false; }
  }

  function holderRt(holderId) {
    let rt = holders.get(holderId);
    if (!rt) {
      rt = { bucket: new Bucket(ACTION_RATE, ACTION_BURST, now()) };
      holders.set(holderId, rt);
    }
    return rt;
  }

  function atJoe(conn) {
    const r = year.footCheck(conn, OWNER_ANSWERS.marketPlace, JOE_R);
    return !!r?.ok;
  }

  /**
   * On foot at the Market board (MARKET_PLACE) -> { ok: true } | { ok: false, code: 'must_walk' | 'not_at_place' }.
   * YEAR's footCheck gives the on-foot rule (live, grounded, not flying or mounted, walked since a teleport): it is
   * asked about a campus place with no distance limit, so only its `ok: true` passes and anything else refuses. The
   * distance is then ECON's own test of the same position YEAR checks against the one market entry.
   */
  function atMarket(conn) {
    const foot = year.footCheck(conn, MARKET_FOOT_ANCHOR, Infinity);
    if (!foot?.ok) return { ok: false, code: foot?.code === 'must_walk' ? 'must_walk' : 'not_at_place' };
    const p = conn?.pos;
    const x = Number(p?.x), z = Number(p?.z);
    const ok = atMarketPlace(x, z) || (year.campus?.hubMarket ? atMarketPlace(x, z, year.campus.hubMarket) : false);
    return ok ? { ok: true } : { ok: false, code: 'not_at_place' };
  }

  // ---- reads ----

  function yearState(holderId) {
    return yearStore.stateOf(holderId);
  }

  function sessionsLeftOf(course, ys) {
    if ((ys?.coursesCompleted || []).includes(course.id)) return 0;
    const done = Number(ys?.courseSessions?.[course.id]?.count || 0);
    return Math.max(0, course.sessionsRequired - done);
  }

  function enrolRow(holderId, courseId) {
    return store.enrolled(holderId).find((e) => e.courseId === courseId) || null;
  }

  /** The enrolled course of a department (at most one by the prerequisite chain; grandfathered rows included). */
  function enrolledOfDept(holderId, deptId) {
    for (const e of store.enrolled(holderId)) {
      const c = lookupCourse(e.courseId);
      if (c && c.deptId === deptId) return { row: e, course: c };
    }
    return null;
  }

  function itemRow(holderId, itemId) {
    if (!Number.isSafeInteger(itemId) || itemId <= 0) return null;
    const r = store.db.prepare('SELECT id, holder, kind, place FROM econ_items WHERE id = ?').get(itemId);
    if (!r || Number(r.holder) !== holderId) return null;
    return r;
  }

  function baseState(holderId, t) {
    const es = store.stateOf(holderId);
    const ys = yearState(holderId);
    const dayKey = renoDayKey(t);
    const enrol = es.enrol.map((e) => {
      const c = lookupCourse(e.courseId);
      return { courseId: e.courseId, grandfathered: e.grandfathered, sessionsLeft: c ? sessionsLeftOf(c, ys) : 0 };
    });
    // Rolling study tasks (spec D1, D9): taskId is the holder's task seq.
    const tasks = store.openTasks(holderId).map((d) => ({
      taskId: d.seq,
      deptId: d.deptId,
      place: d.place,
      text: taskById(d.defId)?.text || '',
    }));
    const tc = store.taskCaps(holderId, t);
    const lastChest = store.lastSessionChest(holderId);
    const lastLesson = store.lastLessonBooks(holderId);
    const out = {
      t: 'econ_state',
      rev: es.rev,
      now: t,
      silver: es.silver,
      pages: es.pages,
      items: es.items.map((i) => ({
        id: i.id, kind: i.kind, qty: i.qty, bound: i.bound, place: i.place, slot: i.slot, wearSlot: i.wearSlot,
      })),
      passes: es.passes,
      enrol,
      tasks,
      caps: {
        bonusLeft: tc.bonusLeft,
        counterLeft: Math.max(0, COUNTER.dailyBooks - store.counterOn(holderId, dayKey)),
        taskReadyAt: tc.readyAt,
      },
      rack: storeRack(renoWeekKey(t)).map((it) => it.id),
      // Books read per course: every progress row, and the bars / read targets the client draws.
      booksPerCourse: BOOKS_PER_COURSE,
      progress: es.progress,
      courses: store.courseBars(holderId),
      guide: { done: es.guideDone },
    };
    if (lastChest != null) out.lastSessionChest = lastChest;
    if (lastLesson) out.lastLessonBooks = lastLesson;
    return out;
  }

  /** econ_state to the given connections of one holder (student and atJoe are per connection). */
  /**
   * The connection's holder, only while it matches the connection's current sign-in. Chat signs a socket in or out at
   * once (conn.account), while YEAR re-binds its holder only on its own next frame or tick: in between, YEAR still
   * names the old holder. ECON then acts for nobody (null) rather than for the old identity (spec 9, `retired`).
   */
  function holderOf(conn) {
    const holderId = year.holderIdOf(conn);
    if (holderId == null) return null;
    let who;
    try { who = store.holderIdentity(holderId); } catch { return null; }
    if (!who || who.retired) return null;
    const pid = typeof conn.account?.pid === 'string' && conn.account.pid ? conn.account.pid : null;
    if (who.kind === 'account' ? who.pid !== pid : pid !== null) return null;
    return holderId;
  }

  /**
   * econ_state to the holder's tabs (or `only`). Only to a socket whose join for this holder succeeded
   * (`joined`, written by the join step alone); any other socket gets nothing (no state, no soldWhileAway, no
   * stateSent). One push per change: a tab is not sent a state identical to the last one it got (rev aside), except
   * `force` (the tab that asked with econ_hello always gets one).
   */
  // Joined means a wrapped socket (econ_cfg sent, its frames reach ECON) whose join succeeded.
  function joinedTo(c, holderId) {
    const e = c ? conns.get(c.id) : null;
    return !!e && e.conn === c && !!e.wrapped && e.joined === holderId;
  }
  // Clearing `joined` also forgets the last state the socket was sent: its next join's state is always sent.
  function unjoin(e) {
    if (!e) return;
    e.joined = null;
    e.lastState = null;
    e.stateAt = undefined;
  }
  // Never throws: a push after a commit cannot turn into a failure of what committed.
  function pushState(holderId, only = null, force = null) {
    try { pushStateNow(holderId, only, force); } catch (err) { log('econ_err', { where: 'push', err: String(err?.message || err) }); }
  }
  function pushStateNow(holderId, only, force) {
    if (closed || !Number.isInteger(holderId)) return;
    const targets = (only ? [only] : year.connsOfHolder(holderId))
      .filter((c) => !unusable(c) && holderOf(c) === holderId && joinedTo(c, holderId));
    if (!targets.length) return;
    // A locked holder's state is not shown (spec 10): its next frame settles it and the state follows.
    try { if (store.debtOf(holderId)) return; } catch { return; }
    let base;
    const t0 = now();
    let edge = Infinity;
    try {
      base = baseState(holderId, t0);
      market?.decorate(base, holderId, t0);
      // The next moment this state changes with time alone, besides the Reno day (the tick checks it).
      if (base.caps?.taskReadyAt > t0) edge = base.caps.taskReadyAt;
      edge = Math.min(edge, market?.timeEdge?.(holderId, t0) ?? Infinity);
    } catch (err) {
      log('econ_err', { where: 'state', err: String(err?.message || err) });
      return;
    }
    const day = renoDayKey(t0);
    let sent = 0;
    for (const c of targets) {
      const j = atJoe(c);
      const e = entryOf(c);
      e.atJoe = j;
      if (!e.wrapped) continue; // econ_cfg first (onJoin pushes once it has sent it)
      // What this tab's state depends on in time (L5): the tick pushes again once one of them changes.
      e.stateAt = t0; e.stateDay = day; e.timeEdge = edge;
      const student = canStudy(c);
      const msg = { ...base, student, atJoe: j, ...market?.perConn(base, student) };
      // One push per change (`now` aside too).
      const fp = JSON.stringify({ ...msg, rev: 0, now: 0, holder: holderId });
      if (fp === e.lastState && c !== force) continue; // nothing changed for this tab since its last state
      // rev rises on every state a connection gets, also across a holder change (the wallet rev is per holder and
      // restarts for a new one); it never falls below the wallet rev.
      e.rev = Math.max(e.rev + 1, base.rev);
      stats.states++;
      if (send(c, { ...msg, rev: e.rev })) { sent++; e.lastState = fp; }
    }
    if (sent) market?.stateSent(holderId, base);
  }

  const relookAfter = new Set(); // holders a settle inside a YEAR hook merged into: relooked after the commit
  function markDirty(holderId) {
    if (!Number.isInteger(holderId)) return;
    dirty.add(holderId);
    if (flushQueued) return;
    flushQueued = true;
    // YEAR hooks run inside YEAR's synchronous transaction; the push runs after it committed (or rolled back). A close
    // before the microtask runs sends nothing.
    queueMicrotask(() => {
      flushQueued = false;
      if (closed) { dirty.clear(); relookAfter.clear(); return; }
      const ids = [...dirty];
      dirty.clear();
      const looks = [...relookAfter];
      relookAfter.clear();
      for (const id of looks) { try { relookHolder(id); } catch { /* looks only */ } }
      for (const id of ids) pushState(id);
    });
  }

  // ---- looks (spec 6.4; the colour clamp waits for the palette in shared/) ----

  function isWearColor(slot, color) {
    return !!WEAR_COLORS.get(slot)?.has(color);
  }

  function setLookField(conn, slot, color) {
    if (unusable(conn) || !conn.look || conn.look[slot] === color) return;
    try { hub.setLook?.(conn, { ...conn.look, [slot]: color }); } catch (err) {
      log('econ_err', { where: 'setLook', err: String(err?.message || err) });
    }
  }

  /** The connection's own colour of a slot, kept the first time a wear colour covers it (per connection, spec 6.4). */
  function rememberPreWear(conn, slot) {
    const e = entryOf(conn);
    if (Object.hasOwn(e.preWear, slot)) return;
    const v = conn?.look?.[slot];
    if (Number.isInteger(v) && !isWearColor(slot, v)) e.preWear[slot] = v;
  }

  /** slot -> colour of the pieces a holder wears (empty for null or an unreadable holder). */
  function wornColors(holderId, allowUnr = false) {
    const out = new Map();
    if (!Number.isInteger(holderId)) return out;
    let items;
    try { items = store.stateOf(holderId).items; } catch { return out; }
    for (const w of items) {
      if (w.place !== 'worn' || !w.wearSlot) continue;
      if (!allowUnr && isUnrWear(w.kind)) continue;
      if (!Object.hasOwn(DEFAULT_WEAR_COLOR, w.wearSlot)) continue; // WARDROBE: hat and hands have no colour field (look.acc draws them)
      const color = itemById(w.kind)?.color;
      if (Number.isInteger(color)) out.set(w.wearSlot, color);
    }
    return out;
  }

  function applyWorn(holderId, conn) {
    const allowUnr = isUnrConn(conn);
    for (const [slot, color] of wornColors(holderId, allowUnr)) {
      rememberPreWear(conn, slot);
      setLookField(conn, slot, color);
    }
    wardrobe.syncLook(conn, holderId, { allowUnr }); // WARDROBE: look.acc from the worn rows
  }

  /**
   * After a holder change on a connection: every slot showing a wear colour the new holder (null: none) does not wear
   * goes back to this connection's own colour (else the default), then the new holder's worn pieces are applied.
   */
  /** Every live tab of the holder takes its looks again (after a merge that may have brought worn clothes). */
  function relookHolder(holderId) {
    for (const c of year.connsOfHolder(holderId)) if (holderOf(c) === holderId) relook(c, holderId);
  }

  function relook(conn, holderId) {
    if (unusable(conn) || !conn.look) return;
    const e = entryOf(conn);
    const allowUnr = isUnrConn(conn);
    const worn = wornColors(holderId, allowUnr);
    for (const slot of WEAR_COLORS.keys()) {
      if (worn.has(slot)) continue;
      const v = conn.look[slot];
      const back = Object.hasOwn(e.preWear, slot) ? e.preWear[slot] : DEFAULT_WEAR_COLOR[slot];
      delete e.preWear[slot];
      if (isWearColor(slot, v) && Number.isInteger(back)) setLookField(conn, slot, back);
    }
    if (holderId != null) applyWorn(holderId, conn);
    else wardrobe.syncLook(conn, null, { allowUnr: false }); // WARDROBE: no holder wears nothing
  }

  // ---- study tasks ----

  // ---- session gate (YEAR hooks) ----

  /**
   * The book gate is in force only once its grandfather pass committed (gate_on_at, written in the same transaction as
   * the grandfathered rows). Until then every session is free, so a failed or interrupted pass never charges a pass
   * for a course that was already under way (spec 2/D8). A read error throws (fail closed: the start is refused).
   */
  function gateOn() {
    return bookGate && !!store.meta('gate_on_at');
  }

  function gateVerdict(holderId, course) {
    if (!gateOn()) return { ok: true, free: true };
    const row = enrolRow(holderId, course.id);
    if (row?.grandfathered) return { ok: true, free: true };
    const ys = yearState(holderId);
    if (OWNER_ANSWERS.tier1FreeBeforeDeclare && !ys?.department && course.tier === 1) return { ok: true, free: true };
    if (!row) return { ok: false, code: 'not_enrolled' };
    const passes = Number(store.stateOf(holderId).passes[course.deptId] || 0);
    if (passes < 1) return { ok: false, code: 'needs_pass' };
    return { ok: true, free: false };
  }

  // YEAR's year_class_start pre-check (outside any transaction). With the gate in force the verdict reads enrolment
  // and passes, which a pending merge or other debt changes, so the holder is settled first: a
  // settle that fails refuses the start with `internal` (the holder is locked, spec 10).
  function canStart(holderId, course) {
    try {
      if (gateOn() && store.debtOf(holderId) && !settled(holderId)) return { ok: false, code: 'internal' };
      const v = gateVerdict(holderId, course);
      return v.ok ? { ok: true } : { ok: false, code: v.code };
    } catch (err) {
      log('econ_err', { where: 'canStart', err: String(err?.message || err) });
      return { ok: false, code: 'internal' };
    }
  }

  /**
   * YEAR calls this once per counted class session, inside its session transaction, before it writes the session row
   * (spec 10.1). The book gate may use a pass or refuse (false rolls YEAR's transaction back, the chest included).
   * A session that goes ahead gives a declared holder one Book Chest (spec D3), gate on or off. A chest that cannot be
   * written fails the session: the error is thrown, so YEAR's transaction rolls back the session row and the pass with
   * it, and the player can attend again (spec 10.1).
   */
  /** YEAR's completion rule with ECON on: books read for the course, in YEAR's open transaction. */
  function booksReadInTx(holderId, courseId) {
    return store.booksRead(holderId, courseId);
  }

  function useInTx(holderId, course, at) {
    // Every grant hook settles the holder first, in this transaction: no grant runs on an unsettled
    // holder, gate on or off. A settle that fails throws and the session rolls back (spec 10). The
    // settle runs debt or not, so it always ends with the refill check (run before YEAR's commit, H1).
    settleHookInTx(holderId, 'session');
    const v = gateVerdict(holderId, course);
    if (!v.ok) return false;
    let usedPass = false;
    if (!v.free) {
      const used = store.usePassInTx(holderId, course.deptId);
      if (!used) return false;
      usedPass = true;
      markDirty(holderId);
    }
    // The lesson's books: LESSON_BOOKS bound Skill Books of the lesson's own course, for every holder.
    // The dormant book gate keeps its one session chest per lesson.
    const where = bookGate ? 'session_chest' : 'lesson_books';
    let g;
    try {
      const t = Number.isFinite(at) ? at : now();
      g = bookGate ? store.sessionChestInTx(holderId, course.id, t) : store.lessonBooksInTx(holderId, course.id, t);
      if (g?.ok === false) throw new Error(`${where} refused: ${g.code}`);
      // The lesson puts its course on a declared player's plan when it can (one enrolment writer, its refill in this
      // transaction); a full plan enrols nothing and the lesson still counts.
      if (!bookGate) {
        const e = store.lessonEnrolInTx(holderId, course.id, t);
        if (e?.ok === false) throw new Error(`lesson_enrol refused: ${e.code}`);
        if (e?.enrolled) store.afterCommit(() => { stats.lessonEnrols++; });
      }
    } catch (err) {
      stats.hookErrors++;
      log('econ_hook_err', { where, holder: holderId, failed: 'session', err: String(err?.message || err) });
      throw err;
    }
    // Counted only once YEAR's transaction committed (a grant failure rolls the pass back with it,
    // and a later failure in the same transaction rolls back both).
    if (usedPass) store.afterCommit(() => { stats.passesUsed++; });
    if (g?.granted) { store.afterCommit(() => { if (bookGate) stats.sessionChests++; else stats.lessonBooks++; }); markDirty(holderId); }
    if (petHooks?.onCourseSessionInTx) {
      try {
        const t = Number.isFinite(at) ? at : now();
        const sessionN = store.sessionsOfCourse(holderId, course.id) + 1;
        petHooks.onCourseSessionInTx(holderId, {
          courseId: course.id,
          sessionN,
          baseXp: course.sessionXp,
          at: t,
          grantDeed: (key, xp) => {
            if (typeof key !== 'string' || !key || !Number.isInteger(xp) || xp <= 0) return { granted: false };
            return yearStore.grantDeedInTx(holderId, key, xp, 0, t) || { granted: false };
          },
        });
      } catch (err) {
        log('econ_hook_err', { where: 'pet_session', holder: holderId, err: String(err?.message || err) });
      }
    }
    // QUAD_FUN: the churro's +5% on a counted lesson: XP only (a YEAR deed under a fixed key, 0 WB, 0 credits), in its own
    // savepoint, so a failure never rolls the lesson back.
    if (quadfunHooks?.onCourseSessionInTx) {
      const t = Number.isFinite(at) ? at : now();
      const sessionN = store.sessionsOfCourse(holderId, course.id) + 1;
      const key = `qf:xp:s:${holderId}:${course.id}:${sessionN}`;
      const baseXp = Number(course.sessionXp) || 0;
      store.quadfunHookInTx(() => {
        let xp = 0;
        quadfunHooks.onCourseSessionInTx(holderId, {
          courseId: course.id, sessionN, baseXp, at: t,
          grantXp: (n) => { if (xp) return 0; xp = store.quadfunXpDeedInTx(holderId, key, n, baseXp, t); return xp; },
        });
        return xp;
      }, 0);
    }
    return true;
  }

  /** A hook step that must commit with YEAR's action: a failure is logged and thrown, so YEAR rolls the action back. */
  function mustInTx(where, holderId, fn) {
    let r;
    try {
      r = fn();
      if (r?.ok === false) throw new Error(`${where} refused: ${r.code}`);
    } catch (err) {
      stats.hookErrors++;
      log('econ_hook_err', { where, holder: holderId, failed: 'action', err: String(err?.message || err) });
      throw err;
    }
    markDirty(holderId);
    return r;
  }

  // A settle inside a YEAR hook (the holder's own launch entitlements and enrolment hygiene, never a merge).
  // It runs on every grant hook, debt or not, and marks the holder for the refill that YEAR's tx() runs last,
  // before its commit (H1), so the tasks are drawn from the transaction's final enrolments and completions.
  function settleHookInTx(holderId, where) {
    return mustInTx(`settle_${where}`, holderId, () => store.settleInTx(holderId));
  }

  // The course reward commits with the completion (spec 10.1): a reward that cannot be written fails the session, the
  // place-quest claim (YEAR's grantDeed with completeCourses) or the merge that completed the course, and the player
  // can do it again. The holder is settled first, on every path; a settle that fails throws, so the
  // session or quest rolls back (spec 10). The one exception is a completion YEAR writes inside the merge
  // it is running (a guest merged into the account that ECON has not recorded, which while ECON is attached
  // is only that merge): it is the merge's, pays nothing, and the merge's hook (mergeInTx) settles both holders.
  function onCourseCompletedInTx(holderId, course, at) {
    const t = Number.isFinite(at) ? at : undefined;
    if (!store.inYearMerge(holderId)) settleHookInTx(holderId, 'course');
    mustInTx('course_reward', holderId, () => store.courseRewardInTx(holderId, course.id, t));
  }

  // First-10-min starter (item #10): YEAR's grantDeed newly wrote 'q:<NEVADAFIT_QUEST_ID>' in its transaction. The
  // holder is settled first (as for a course reward), then NEVADAFIT_STARTER_WB is paid once per player. A refusal (ECON
  // not launched, a retired holder) pays nothing and keeps the quest; a throw rolls the deed back, so the quest is
  // claimed again. The holder is marked dirty: econ_state goes out right after YEAR's commit. -> { silver }
  function onQuestDeedInTx(holderId, deedKey, at) {
    if (deedKey !== `q:${NEVADAFIT_QUEST_ID}`) return { silver: 0 };
    const t = Number.isFinite(at) ? at : undefined;
    settleHookInTx(holderId, 'quest');
    let r;
    try {
      r = store.questRewardInTx(holderId, NEVADAFIT_QUEST_ID, t);
    } catch (err) {
      stats.hookErrors++;
      log('econ_hook_err', { where: 'quest_reward', holder: holderId, failed: 'action', err: String(err?.message || err) });
      throw err;
    }
    if (r?.ok !== true || r.granted !== true) return { silver: 0 };
    markDirty(holderId);
    return { silver: Math.max(0, Number(r.silver) || 0) };
  }

  // The starter commits with the declaration ECON sees (spec 2, D7; One of only two starter sources, with the
  // launch snapshot). The holder's debt is settled first (a pending merge may bring the carrying guest's starter
  // marker), then the starter, once per holder. A failure fails the declaration.
  // A new major can make an enrolled course give tasks (a grandfathered one, for example), so the open tasks are
  // topped up here too, debt or not (spec D1).
  // The starter answers YEAR's first declaration only (`first: true`); a switch never pays one. A first
  // declaration ECON did not see is listed by `econ report`, never paid by a later switch.
  function onDeclaredInTx(holderId, deptId, info) {
    settleHookInTx(holderId, 'declare'); // debt or not: its refill check runs before YEAR's commit (H1, H2)
    if (info?.first === true) mustInTx('starter', holderId, () => store.starterInTx(holderId));
  }

  // Merge and forget must not half-happen: a throw rolls YEAR's merge / forget back with it.
  // A live merge runs in YEAR's merge transaction (spec 10; while ECON is attached
  // every merge is live, none is ever pending): the guest's own settle, the account's own, the merge body, the
  // account's own again, then one task refill (store mergeStepBody). Any failure throws, so YEAR rolls the merge back
  // whole, the guest keeps its assets, and the sign-in leaves the socket on its guest (spec 10.1). The account's live
  // tabs are relooked after the commit (a carried guest may bring worn clothes).
  function mergeInTx(guestId, accountId, at, complete) {
    const t = Number.isFinite(at) ? at : undefined;
    // No other merge into the account may be pending while ECON is attached (G1): if one is, the merge is refused whole
    // rather than run out of YEAR's order (fail closed; it cannot happen through ECON's own attach).
    const other = store.otherPendingInto(accountId, guestId);
    if (other !== null) {
      stats.hookErrors++;
      log('econ_hook_err', { where: 'merge', holder: accountId, failed: 'action', err: `guest ${other} is merged into the account and not replayed` });
      throw new Error(`econ merge refused: guest ${other} is merged into ${accountId} and not replayed`);
    }
    const r = mustInTx('merge', accountId, () => store.mergeInTx(guestId, accountId, t, { complete }));
    if (!store.mergedGuest(guestId)) throw new Error(`econ merge of guest ${guestId} did not run`);
    relookAfter.add(accountId);
    return r;
  }

  function forgetInTx(holderId) {
    const r = store.forgetInTx(holderId);
    if (r?.ok === false) throw new Error(`econ forget refused: ${r.code}`);
    holders.delete(holderId);
    market?.forgetHolder(holderId);
    return r;
  }

  // ---- message handlers ----

  /** econ_result to the sender. ctx: context the client shows with an error (courseId, kind, deptId), never overriding. */
  function reply(conn, req, r, ctx = null) {
    const out = { t: 'econ_result', req };
    for (const [k, v] of Object.entries(r || fail('internal'))) if (!RESULT_DROP.has(k)) out[k] = v;
    if (!out.ok && ctx) {
      for (const [k, v] of Object.entries(ctx)) if (typeof v === 'string' && v && out[k] === undefined) out[k] = v;
    }
    if (!out.ok) stats.rejected++;
    stats.results++;
    send(conn, out);
  }

  /** Run one mutating action through withRequest, answer the sender, then push econ_state to the holder's tabs. */
  function act(conn, holderId, msg, fn, after, ctx = null) {
    const req = reqOf(msg);
    const context = typeof ctx === 'function' ? () => { try { return ctx(); } catch { return null; } } : () => ctx;
    if (!validReq(req)) { reply(conn, req, fail('bad_args'), context()); return; }
    let r;
    let ran = false; // false: withRequest answered from the stored result of an earlier commit (a replay)
    try {
      r = store.withRequest(holderId, req, () => { ran = true; return fn(); });
    } catch (err) {
      log('econ_err', { id: conn.id, msg: msg.t, err: String(err?.message || err) });
      r = fail('internal');
    }
    if (r?.ok && after) {
      try { after(r, { replay: !ran }); } catch (err) { log('econ_err', { id: conn.id, msg: msg.t, where: 'after', err: String(err?.message || err) }); }
    }
    reply(conn, req, r, r?.ok ? null : context());
    if (r?.ok) pushState(holderId);
  }

  /**
   * The lock (spec 10): a holder with unfinished reconciliation (store.debtOf: a launch entitlement not yet written, the
   * snapshot's starter or the welcome, or a completed course still enrolled; Never a merge, every ECON-off
   * merge is replayed before ECON attaches) is settled in one transaction first. When that throws, or the debt
   * cannot be read, ECON does nothing for the holder: every econ_* frame is refused with `retired` (the client says
   * "Still loading your save, try again in a moment" and asks again), its state is not pushed, and the next frame tries
   * again. Nothing falls back to another holder, and no process flag remembers an outcome. -> true when clear
   */
  function settled(holderId) {
    let debt;
    try {
      // The lock check of a joined socket has the join's shape: every read it acts on is inside its one
      // transaction (the debt, and what is left after the settle and its refills); a read that fails there is a lock
      // with nothing written, and nothing after the commit can turn a settle that committed into a lock.
      const r = yearStore.tx(() => {
        debt = store.debtOf(holderId);
        if (!debt) return { s: null, left: null };
        const s = store.settleInTx(holderId);
        store.flushRefillsInTx();
        return { s, left: store.debtOf(holderId) };
      });
      if (!r.s) return !r.left;
      stats.settled++;
      log('econ_settle', { holder: holderId, starter: !!r.s?.starter, welcome: !!r.s?.welcome, enrolled: r.s?.unenrolled || 0 });
      markDirty(holderId);
      return !r.left;
    } catch (err) {
      stats.locked++;
      log('econ_locked', { holder: holderId, debt: debt ? { starter: debt.starter, welcome: debt.welcome, enrolled: debt.enrolled?.length || 0 } : null, err: String(err?.message || err) });
      return false;
    }
  }

  const courseCtx = (msg) => {
    const c = lookupCourse(msg.courseId);
    return c ? { courseId: c.id, deptId: c.deptId } : null;
  };
  const kindCtx = (msg) => (itemById(msg.kind) ? { kind: msg.kind } : null);

  /**
   * The join step: how every socket enters ECON for a holder, whatever the holder owes. Adoption at
   * attach (publish), econ_hello, an identity change (sign-in, sign-out, merge rebind) and the first econ frame of a
   * socket that has not joined this holder all run it. One transaction: the holder's own settle (its debt, if any, the
   * welcome included), the wallet, and the refill check (run before the commit, H1). So what a tab can claim never depends on
   * whether an earlier tab said hello or paid a welcome. A failure is the lock (spec 10): logged
   * econ_locked, nothing changed, the next frame tries again. -> true when the holder is clear
   */
  const walletRev = (holderId) => Number(yearStore.db.prepare('SELECT rev FROM econ_wallet WHERE holder = ?').get(holderId)?.rev ?? -1);
  function join(holderId, { push = true, out = null } = {}) {
    let debt = null;
    try {
      // Every read of the join is inside its transaction (the debt, the revision
      // before and after, the debt left, after its refills): its commit is its last step that can fail, and nothing
      // after it can turn a committed join into a lock. The settle pays the welcome when it is owed (ownSettleBody).
      const r = yearStore.tx(() => {
        debt = store.debtOf(holderId);
        const rev0 = walletRev(holderId);
        const s = store.settleInTx(holderId);
        if (s?.ok === false) throw new Error(`settle refused: ${s.code}`);
        const w = store.ensureWalletInTx(holderId);
        if (w?.ok === false) throw new Error(`wallet refused: ${w.code}`);
        // The UNR welcome (v1) and UNR Verification Chest: chat's flags are read here (a read that fails grants
        // nothing now; a later join asks again); the grants and their markers are in this transaction, the redeems
        // after the commit.
        const id = store.holderIdentity(holderId);
        const pid = id && id.kind === 'account' && !id.retired && id.pid ? id.pid : null;
        const pending = pid ? unrPending(pid) : false;
        const u = pid ? store.unrWelcomeInTx(holderId, pending) : null;
        const chestPending = unrChestOn && pid ? unrChestPending(pid) : false;
        const uc = unrChestOn && pid ? store.unrChestInTx(holderId, chestPending) : null;
        store.flushRefillsInTx();
        return {
          s, u, uc,
          redeem: u?.marker && pending ? pid : null,
          redeemChest: uc?.marker && chestPending ? pid : null,
          changed: walletRev(holderId) !== rev0,
          left: store.debtOf(holderId),
        };
      });
      if (r.redeem) unrRedeem(holderId, r.redeem, !!r.u?.granted);
      if (r.redeemChest) unrChestRedeem(holderId, r.redeemChest, !!r.uc?.granted);
      if (debt) {
        stats.settled++;
        log('econ_settle', { holder: holderId, starter: !!r.s?.starter, welcome: !!r.s?.welcome, enrolled: r.s?.unenrolled || 0 });
      }
      // The holder's other tabs see what the join changed (a settle, the welcome, new tasks); nothing changed, no push.
      if (out) out.changed = !!(debt || r.changed);
      if (push && (debt || r.changed)) markDirty(holderId);
      return !r.left;
    } catch (err) {
      stats.locked++;
      log('econ_locked', { holder: holderId, debt: debt ? { starter: debt.starter, welcome: debt.welcome, enrolled: debt.enrolled?.length || 0 } : null, err: String(err?.message || err) });
      return false;
    }
  }

  /** chat's pending UNR welcome flag for an account (hub.auth, #356); false when unknown or the read fails. */
  function unrPending(pid) {
    if (typeof hub.auth?.hasUnrWelcomePending !== 'function') return false;
    try { return hub.auth.hasUnrWelcomePending(pid) === true; } catch (err) {
      log('econ_unr_welcome_err', { step: 'pending', err: String(err?.message || err) });
      return false;
    }
  }

  /**
   * After the join's commit (best effort, never throws): consumes chat's flag. A failure leaves it pending; ECON's marker
   * is written, so a later join redeems again and grants nothing (once per account, also across a crash here).
   */
  function unrRedeem(holderId, pid, granted) {
    let redeemed = false;
    try {
      if (typeof hub.auth?.redeemUnrWelcome === 'function') redeemed = hub.auth.redeemUnrWelcome(pid) === true;
    } catch (err) {
      try { log('econ_unr_welcome_err', { step: 'redeem', holder: holderId, err: String(err?.message || err) }); } catch {}
      return;
    }
    try { log('econ_unr_welcome', { holder: holderId, granted, redeemed }); } catch {}
  }

  /** chat's pending UNR Verification Chest flag for an account; false when unknown or the read fails. */
  function unrChestPending(pid) {
    if (typeof hub.auth?.hasUnrChestPending !== 'function') return false;
    try { return hub.auth.hasUnrChestPending(pid) === true; } catch (err) {
      log('econ_unr_chest_err', { step: 'pending', err: String(err?.message || err) });
      return false;
    }
  }

  /**
   * After the join's commit (best effort, never throws): consumes chat's chest flag. A failure leaves it pending; ECON's
   * marker is written, so a later join redeems again and grants nothing (once per account, also across a crash here).
   */
  function unrChestRedeem(holderId, pid, granted) {
    let redeemed = false;
    try {
      if (typeof hub.auth?.redeemUnrChest === 'function') redeemed = hub.auth.redeemUnrChest(pid) === true;
    } catch (err) {
      try { log('econ_unr_chest_err', { step: 'redeem', holder: holderId, err: String(err?.message || err) }); } catch {}
      return;
    }
    try { log('econ_unr_chest', { holder: holderId, granted, redeemed }); } catch {}
  }

  /**
   * The socket's entry for `holderId`: the join step once per (socket, holder), the lock afterwards.
   * `joined` is written here and by econ_hello only: cleared at the start of every join attempt and on any failure
   * (a lock that fails too), set to the holder only after a join that succeeded. -> clear
   */
  function entered(conn, holderId) {
    const e = entryOf(conn);
    if (e.joined === holderId) {
      if (settled(holderId)) return true;
      unjoin(e);
      return false;
    }
    unjoin(e);
    if (!join(holderId)) return false;
    e.joined = holderId;
    return true;
  }

  // econ_hello runs the join step again (H2), whether or not this socket joined already.
  function onHello(conn, holderId, t) {
    // A hello is a join attempt like any other: `joined` is cleared first and set again only
    // when this join succeeds, so a failed repeat hello leaves the socket answering `retired` (no spend for anyone).
    // HandleRaw cleared `joined` before it read anything (the holder's identity included); cleared again
    // here for a direct caller.
    unjoin(entryOf(conn));
    const dayKey = renoDayKey(t);
    // Nothing half done (one transaction); a failure sends no state for now, the client asks again. The join reads
    // what changed inside its transaction (L3); the hello pushes the state itself below (to every tab when the join
    // changed it), so the join does not queue a second push.
    const out = {};
    if (!join(holderId, { push: false, out })) return;
    entryOf(conn).joined = holderId;
    // After the commit (L3): nothing below can fail the join; each part is on its own (logged, never thrown).
    const ipHash = conn.meta?.s2?.ipHash;
    if (typeof ipHash === 'string' && ipHash) {
      try { store.logIp(holderId, dayKey, ipHash); } catch { /* ignore */ }
    }
    // econ_cfg again (the client's ECON code may load after the cfg sent at connect), then the looks from ECON's own
    // state (this also repairs a tab whose merge notice YEAR could not send), then the state.
    send(conn, cfgMsg());
    try { relook(conn, holderId); } catch (err) { log('econ_err', { where: 'hello_look', err: String(err?.message || err) }); }
    if (out.changed) pushState(holderId, null, conn);
    else pushState(holderId, conn, conn);
  }

  function onEnrol(conn, holderId, msg) {
    act(conn, holderId, msg, () => {
      if (!canStudy(conn)) return fail('visitor');
      const course = lookupCourse(msg.courseId);
      if (!course) return fail('bad_args');
      // The store owns the enrolment rules (needs_major, course_already_completed, prereq_required, dept_enrolled,
      // load_full); its codes go to econ_result unchanged.
      const r = store.enrolInTx(holderId, course.id);
      if (!r.ok) return r.code === 'prereq_required' && course.prereq ? { ...r, prereq: course.prereq } : r;
      return r;
    }, null, courseCtx(msg));
  }

  function onUnenrol(conn, holderId, msg) {
    act(conn, holderId, msg, () => {
      if (!canStudy(conn)) return fail('visitor');
      const course = lookupCourse(msg.courseId);
      if (!course) return fail('bad_args');
      const active = typeof year.activeClassOf === 'function' ? year.activeClassOf(holderId) : null;
      if (active && active.courseId === course.id) return fail('lesson_active');
      // The store's one enrolment writer refills.
      return store.unenrolInTx(holderId, course.id);
    }, null, courseCtx(msg));
  }

  function onTask(conn, holderId, msg, t) {
    // The task's department for the audit log, read before the claim deletes the row.
    const seq = msg.taskId;
    const isSeq = Number.isSafeInteger(seq) && seq > 0;
    const before = isSeq ? store.openTasks(holderId).find((d) => d.seq === seq) : null;
    act(conn, holderId, msg, () => {
      if (!canStudy(conn)) return fail('visitor');
      if (!isSeq) return fail('bad_args');
      const ys = yearState(holderId);
      if (!ys) return fail('retired');
      if (!ys.department) return fail('needs_major');
      const task = store.openTasks(holderId).find((d) => d.seq === seq);
      if (!task) return fail('no_task');
      // The 20 s gap first (spec D1): a script polling the claim learns retryMs without a foot check.
      const caps = store.taskCaps(holderId, t);
      if (caps.readyAt > t) return fail('task_too_soon', { retryMs: caps.readyAt - t });
      const def = taskById(task.defId);
      const foot = year.footCheck(conn, task.place, def?.r ?? 30);
      if (!foot?.ok) return fail(foot?.code === 'not_at_place' ? 'not_at_place' : 'must_walk', { place: task.place });
      // The bonus XP deed commits inside the claim (store, spec 9/10): a deed YEAR cannot write rolls the claim back.
      // A grant: the holder is settled first in this transaction (the frame lock normally did already).
      if (store.debtOf(holderId)) store.settleInTx(holderId);
      return store.claimTaskInTx(holderId, seq, t);
    }, (r, { replay }) => {
      if (replay) return;
      stats.tasksClaimed++;
      // YEAR's state (the XP just committed) to this holder's tabs, never one whose identity changed (spec 9).
      if (r.xp > 0) year.syncHolder?.(holderId, 'econ_task', (c) => holderOf(c) === holderId);
    }, () => (before ? { deptId: before.deptId } : null));
  }

  /**
   * Whether YEAR would let the holder start `course` now, apart from ECON's pass gate (spec D4): YEAR's read-only
   * start check, with no cooldown (a temporary refusal still counts as attendable). ECON keeps no copy of YEAR's day
   * or limit rules; if YEAR cannot answer, the course counts as attendable.
   */
  function attendableNow(holderId, course, t) {
    if (typeof yearStore.canStartSession !== 'function') return true;
    try {
      const r = yearStore.canStartSession(holderId, course.deptId, 0, t);
      if (!r || typeof r !== 'object') return true;
      if (r.ok) return !r.course || r.course.id === course.id;
      return r.code === 'cooldown';
    } catch {
      return true;
    }
  }

  function needInputs(holderId) {
    // The book rule: the store rolls course books from the holder's chest plan (on-course set, major, any; pity),
    // read inside the open transaction. Department books no longer drop.
    if (!bookGate) return { courses: true };
    const es = store.stateOf(holderId);
    const books = {};
    for (const it of es.items) {
      const item = itemById(it.kind);
      if (item?.category === 'book') books[item.deptId] = (books[item.deptId] || 0) + it.qty;
    }
    return gateNeedInputs(holderId, es, books);
  }

  /** The dormant book gate's need rule (sessions short of passes; ECON_BOOK_GATE, never set by a release). */
  function gateNeedInputs(holderId, es, books) {
    const ys = yearState(holderId);
    const t = now();
    const enrolled = [];
    for (const e of es.enrol) {
      const c = lookupCourse(e.courseId);
      if (!c) continue;
      const sessionsLeft = sessionsLeftOf(c, ys);
      enrolled.push({
        deptId: c.deptId,
        grandfathered: e.grandfathered,
        sessionsLeft,
        attendable: !e.grandfathered && sessionsLeft > 0 && attendableNow(holderId, c, t),
      });
    }
    return computeNeed({ enrolled, passes: es.passes, books });
  }

  function onUse(conn, holderId, msg) {
    act(conn, holderId, msg, () => {
      if (!Number.isSafeInteger(msg.itemId) || msg.itemId <= 0) return fail('bad_args');
      const row = itemRow(holderId, msg.itemId);
      if (!row) return fail('no_item');
      const item = itemById(row.kind);
      const cat = item?.category;
      if (cat === 'chest') {
        if (row.kind === UNR_CHEST_ID) {
          if (!isUnrConn(conn)) return fail('no_use', { reason: 'unr_only' });
          return store.openContainerInTx(holderId, row.id, { allowUnr: true });
        }
        if (!canStudy(conn)) return fail('visitor');
        return store.openContainerInTx(holderId, row.id, needInputs(holderId));
      }
      if (cat === 'box') return store.openContainerInTx(holderId, row.id, {});
      if (cat === 'book') {
        if (!canStudy(conn)) return fail('visitor');
        // The dormant book gate (ECON_BOOK_GATE, never set by a release) keeps its class-pass read.
        if (bookGate) {
          const ys = yearState(holderId);
          const hit = enrolledOfDept(holderId, item.deptId);
          return store.readBookInTx(holderId, row.id, {
            enrolled: !!hit,
            grandfathered: !!hit?.row.grandfathered,
            sessionsLeft: hit ? sessionsLeftOf(hit.course, ys) : 0,
          });
        }
        // A book counts for a course: the same read as econ_read, default target.
        return store.readInTx(holderId, { itemId: row.id }, now());
      }
      if (cat === 'wear') return store.wearInTx(holderId, row.id, { allowUnr: isUnrConn(conn) });
      return fail('no_use', { reason: 'unknown' });
    }, (r, { replay }) => {
      if (replay) return; // the first answer already applied the look
      if (r.opened) stats.chestsOpened++;
      if (r.deptId && r.passes != null) stats.booksRead++;
      if (r.courseId && r.books != null) afterRead(holderId, r);
      const piece = r.wearSlot && r.kind ? itemById(r.kind) : null;
      const slot = piece?.category === 'wear' ? r.wearSlot : null;
      const color = piece?.color;
      if (slot && Number.isInteger(color) && Object.hasOwn(DEFAULT_WEAR_COLOR, slot)) { // WARDROBE: colour slots only
        for (const c of year.connsOfHolder(holderId)) {
          if (holderOf(c) !== holderId) continue; // never a socket mid sign-in, sign-out or switch (spec 9)
          if (isUnrWear(piece.id) && !isUnrConn(c)) continue;
          rememberPreWear(c, slot);
          setLookField(c, slot, color);
        }
      }
      if (slot) { // WARDROBE: look.acc after a wear (and the swap it may have made)
        for (const c of year.connsOfHolder(holderId)) {
          if (holderOf(c) === holderId) wardrobe.syncLook(c, holderId, { allowUnr: isUnrConn(c) });
        }
      }
    }, () => {
      const row = itemRow(holderId, msg.itemId);
      const item = row ? itemById(row.kind) : null;
      return item ? { kind: item.id, deptId: item.deptId } : null;
    });
  }

  /** After a committed read (not a replay): YEAR's state (credits, XP) and its course notice for a completion. */
  function afterRead(holderId, r) {
    stats.booksRead++;
    const completed = Array.isArray(r.completed) ? r.completed : [];
    if (!completed.length) return;
    stats.coursesByBooks += completed.length;
    const accept = (c) => holderOf(c) === holderId;
    try { year.notifyCompleted?.(holderId, completed, accept); } catch (err) { log('econ_err', { where: 'read_notice', err: String(err?.message || err) }); }
    year.syncHolder?.(holderId, 'econ_read', accept);
  }

  /**
   * econ_read { kind | itemId, courseId?, req }: one Skill Book counts for a course. The store picks the
   * stack (bound first) and the course (courseId, else the default pick) and runs YEAR's completion check in the same
   * transaction.
   */
  function onRead(conn, holderId, msg, t) {
    act(conn, holderId, msg, () => {
      if (!canStudy(conn)) return fail('visitor');
      const hasItem = msg.itemId !== undefined;
      if (hasItem ? !Number.isSafeInteger(msg.itemId) || msg.itemId <= 0 : typeof msg.kind !== 'string') return fail('bad_args');
      if (msg.courseId !== undefined && (typeof msg.courseId !== 'string' || !lookupCourse(msg.courseId))) return fail('bad_args');
      if (bookGate) return fail('no_use', { reason: 'book_gate' });
      return store.readInTx(holderId, { itemId: hasItem ? msg.itemId : null, kind: hasItem ? null : msg.kind, courseId: msg.courseId ?? null }, t);
    }, (r, { replay }) => { if (!replay) afterRead(holderId, r); }, () => {
      const item = typeof msg.kind === 'string' ? itemById(msg.kind) : (itemRow(holderId, msg.itemId) ? itemById(itemRow(holderId, msg.itemId).kind) : null);
      return item?.category === 'book' ? { kind: item.id, deptId: item.deptId } : null;
    });
  }

  /** econ_guide_done { req }: the first-time guide is done for this holder (idempotent, guests and accounts). */
  function onGuideDone(conn, holderId, msg) {
    act(conn, holderId, msg, () => store.guideDoneInTx(holderId));
  }

  function onUnwear(conn, holderId, msg) {
    act(conn, holderId, msg, () => store.unwearInTx(holderId, msg.wearSlot), (r, { replay }) => {
      if (replay) return; // the first answer already restored the colour (and used up the snapshot)
      const slot = r.wearSlot;
      for (const c of year.connsOfHolder(holderId)) { // each tab back to its own colour
        if (holderOf(c) !== holderId) continue; // never a socket mid sign-in, sign-out or switch (spec 9)
        const e = entryOf(c);
        const back = Object.hasOwn(e.preWear, slot) ? e.preWear[slot] : DEFAULT_WEAR_COLOR[slot];
        delete e.preWear[slot];
        if (Number.isInteger(back)) setLookField(c, slot, back);
        wardrobe.syncLook(c, holderId, { allowUnr: isUnrConn(c) }); // WARDROBE: look.acc after a take-off
      }
    });
  }

  function onCounterSell(conn, holderId, msg, t) {
    act(conn, holderId, msg, () => {
      if (!atJoe(conn)) return fail('not_at_place', { place: OWNER_ANSWERS.marketPlace });
      return store.counterSellInTx(holderId, msg.kind, msg.qty, renoDayKey(t));
    }, null, kindCtx(msg));
  }

  function onStoreBuy(conn, holderId, msg, t) {
    act(conn, holderId, msg, () => {
      if (!atJoe(conn)) return fail('not_at_place', { place: OWNER_ANSWERS.marketPlace });
      return store.storeBuyInTx(holderId, msg.kind, renoWeekKey(t));
    }, null, kindCtx(msg));
  }

  function onPageBuy(conn, holderId, msg) {
    act(conn, holderId, msg, () => {
      if (store.stateOf(holderId).pages >= 2) return fail('page_max'); // page 3 is spec cut two
      return store.pageBuyInTx(holderId);
    });
  }

  function handleRaw(conn, data, isBinary) {
    if (closed || isBinary || conn.closing || conn.closed || conn.phase !== 'live') return false;
    const len = data.length ?? data.byteLength ?? 0;
    if (len > MAX_FRAME_BYTES) return false;
    const str = data.toString('utf8');
    if (!ECON_RE.test(str)) return false;
    let msg = null;
    try { msg = JSON.parse(str); } catch { msg = null; }
    const isEcon = msg && typeof msg === 'object' && !Array.isArray(msg) && typeof msg.t === 'string' && msg.t.startsWith('econ_');
    // Not JSON (or not an object) but literally an econ_ frame: ECON answers bad_args, the hub records no violation.
    // Anything else (a \u-escaped or non-econ frame) stays the hub's.
    if (!isEcon && !(msg === null && ECON_LITERAL_RE.test(str))) return false;

    const t = now();
    const okRate = conn.buckets?.['*'] ? conn.buckets['*'].take(t) : true;
    conn.lastMsgAt = t;
    conn.bytesIn = (conn.bytesIn || 0) + len;
    if (hub.stats) { hub.stats.msgsIn++; hub.stats.bytesIn += len; }
    stats.frames++;
    if (!okRate) { stats.rate++; stats.rejected++; return true; }
    if (!isEcon) { reply(conn, null, fail('bad_args')); return true; } // reply() counts the rejection
    if (len > (msg.t === 'econ_mkt_query' ? MAX_QUERY_FRAME : MAX_FRAME)) { reply(conn, reqOf(msg), fail('bad_args')); return true; }
    // Econ_hello is a join attempt; clearing `joined` is its first statement, before any
    // read (the holder's identity below included), so a hello that fails anywhere leaves the socket unjoined.
    if (msg.t === 'econ_hello') unjoin(entryOf(conn));

    // The holder of this connection's current sign-in only (holderOf): right after a sign-in, sign-out or account
    // switch that YEAR has not applied yet, the frame is refused (retired) and nothing touches the old holder.
    const holderId = holderOf(conn);
    if (holderId == null) {
      if (year.holderIdOf(conn) != null) stats.staleHolder++;
      if (msg.t !== 'econ_hello') reply(conn, reqOf(msg), fail('retired'));
      return true;
    }
    // The join step on this socket's first frame for the holder (H2), the lock (spec 10) on later ones: unfinished
    // reconciliation is settled first; if it cannot be, nothing is done for this holder and the frame is refused the
    // same way (a hello gets no state); the next frame tries again. econ_hello runs the join itself (onHello).
    if (msg.t !== 'econ_hello' && !entered(conn, holderId)) {
      if (msg.t !== 'econ_hello') reply(conn, reqOf(msg), fail('retired'));
      return true;
    }
    if (market && msg.t.startsWith('econ_mkt_')) { market.handle(conn, holderId, msg, t); return true; }
    if (!VISITOR_FRAMES.has(msg.t) && visitorLocked(conn, holderId)) { reply(conn, reqOf(msg), fail('visitor')); return true; } // PLAY_FIRST
    if (!holderRt(holderId).bucket.take(t)) {
      stats.rate++;
      if (msg.t !== 'econ_hello') reply(conn, reqOf(msg), fail('rate'));
      else stats.rejected++;
      return true;
    }
    try {
      switch (msg.t) {
        case 'econ_hello': onHello(conn, holderId, t); break;
        case 'econ_enrol': onEnrol(conn, holderId, msg); break;
        case 'econ_unenrol': onUnenrol(conn, holderId, msg); break;
        case 'econ_task': onTask(conn, holderId, msg, t); break;
        case 'econ_use': onUse(conn, holderId, msg); break;
        case 'econ_read': onRead(conn, holderId, msg, t); break;
        case 'econ_guide_done': onGuideDone(conn, holderId, msg); break;
        case 'econ_unwear': onUnwear(conn, holderId, msg); break;
        case 'econ_move': act(conn, holderId, msg, () => store.moveInTx(holderId, msg.itemId, msg.slot, msg.qty)); break;
        case 'econ_sort': act(conn, holderId, msg, () => store.sortInTx(holderId)); break;
        case 'econ_destroy': act(conn, holderId, msg, () => store.destroyInTx(holderId, msg.itemId, msg.qty)); break;
        case 'econ_counter_sell': onCounterSell(conn, holderId, msg, t); break;
        case 'econ_store_buy': onStoreBuy(conn, holderId, msg, t); break;
        case 'econ_page_buy': onPageBuy(conn, holderId, msg); break;
        case 'econ_claim_pending': act(conn, holderId, msg, () => store.claimPendingInTx(holderId, msg.itemId)); break;
        case 'econ_wd_buy': wardrobe.onBuy(conn, holderId, msg, t); break; // WARDROBE: the season's stall
        default: reply(conn, reqOf(msg), fail('bad_args'));
      }
    } catch (err) {
      log('econ_err', { id: conn.id, msg: msg.t, err: String(err?.message || err) });
      reply(conn, reqOf(msg), fail('internal'));
    }
    return true;
  }

  // ---- connections ----

  function cfgMsg() {
    let book = bookGate;
    // A failed read keeps the switch value (book: true when ECON_BOOK_GATE=1, so the client still shows passes). cfg is
    // advisory: the same failure refuses every class start (canStart answers internal), so nothing is ever free by it.
    try { book = gateOn(); } catch { /* keep the switch value */ }
    return { t: 'econ_cfg', on: true, book, market: market ? market.mode() : false, ...wardrobe.cfg(now()) }; // WARDROBE: its sale state
  }

  function entryOf(conn) {
    let e = conns.get(conn.id);
    if (!e || e.conn !== conn) {
      e = { conn, holderId: null, joined: null, wrapped: false, atJoe: false, rev: 0, preWear: {} };
      conns.set(conn.id, e);
    }
    return e;
  }

  /**
   * A socket joins ECON: adopt it (ECON's message wrapper and a removable close cleanup), then publish (econ_cfg, worn
   * looks, state). At attach this runs for the open sockets only after every fallible step has succeeded;
   * each socket on its own, so one socket's failure is logged and touches no other socket and never undoes the attach.
   */
  function onJoin(conn) {
    if (closed || !conn) return;
    if (entryOf(conn).wrapped) return;
    try {
      adopt(conn);
      publish(conn);
    } catch (err) {
      log('econ_err', { where: 'join', id: conn.id, err: String(err?.message || err) });
    }
  }

  function adopt(conn) {
    const e = entryOf(conn);
    // Both halves or neither: `wrapped` is set first and each half is recorded on the entry
    // before it is attached, so a throw anywhere below is undone whole (undoAdopt): the socket is exactly as it was,
    // told nothing (publish never runs for it), and is never half wrapped. The close cleanup goes on first, the message
    // wrapper last.
    e.wrapped = true;
    try {
      if (typeof conn.ws?.once === 'function') {
        const onClose = () => { if (conns.get(conn.id)?.conn === conn) conns.delete(conn.id); };
        e.onClose = onClose; // removed by unwrapAll (close()), so no listener of ECON's stays on a live socket
        conn.ws.once('close', onClose);
      }
      const orig = conn.onMsg;
      if (orig && conn.ws) {
        // Closed (close() or a failed attach): a pure pass-through, even if another module wrapped this one since.
        const wrapped = (data, isBinary) => {
          if (!closed && handleRaw(conn, data, isBinary)) return;
          orig(data, isBinary);
        };
        e.orig = orig;
        e.wrapper = wrapped;
        conn.ws.off('message', orig);
        conn.onMsg = wrapped;
        conn.ws.on('message', wrapped);
      }
    } catch (err) {
      undoAdopt(e);
      throw err;
    }
  }

  /** A failed adopt, undone whole: no close cleanup, the original message listener exactly once, onMsg restored. */
  function undoAdopt(e) {
    const { conn, orig, wrapper, onClose } = e;
    if (onClose) {
      try { conn.ws?.off?.('close', onClose); } catch { /* ignore */ }
      e.onClose = null;
    }
    if (wrapper) {
      try {
        conn.ws.off('message', wrapper);
        if (!conn.ws.listeners('message').includes(orig)) conn.ws.on('message', orig);
        conn.onMsg = orig;
      } catch { /* ignore */ }
      e.wrapper = null;
    }
    e.wrapped = false;
    unjoin(e);
  }

  function publish(conn) {
    const e = entryOf(conn);
    send(conn, cfgMsg());
    const holderId = holderOf(conn);
    if (holderId != null) {
      e.holderId = holderId;
      applyWorn(holderId, conn);
      // Adoption is a join, debt or not (the settle, the welcome, the refill check), so its state can be
      // shown (a locked holder's state never is). A failed join leaves it to the next frame.
      if (entered(conn, holderId)) pushState(holderId, conn);
    }
  }

  /**
   * Put every socket ECON wrapped back on the handler it had (when ECON's wrapper is still the outermost one) and take
   * ECON's close cleanup off it.
   */
  function unwrapAll() {
    for (const e of conns.values()) {
      const { conn, orig, wrapper, onClose } = e;
      if (onClose) {
        try { conn.ws?.off?.('close', onClose); } catch { /* ignore */ }
        e.onClose = null;
      }
      if (!wrapper || conn.onMsg !== wrapper || !conn.ws) continue;
      try {
        conn.ws.off('message', wrapper);
        conn.ws.on('message', orig);
        conn.onMsg = orig;
      } catch { /* the wrapper is a pass-through once closed */ }
      e.wrapper = null;
    }
  }

  function onHolderChange(conn, holderId, reason) {
    if (closed || !conn) return;
    const known = conns.get(conn.id);
    const prev = known && known.conn === conn ? known.holderId : null;
    if (holderId == null) {
      if (reason === 'close') conns.delete(conn.id);
      else if (known) { known.holderId = null; unjoin(known); relook(conn, null); }
    } else {
      // Another holder (sign-in, sign-out, switch) is a new join for this socket; until it succeeds the
      // socket gets nothing and its frames answer `retired`.
      if (known && known.conn === conn && known.joined !== holderId) unjoin(known);
      // YEAR re-binds every tab of an account on a merge (account_merged), also a tab whose sign-out or switch YEAR has
      // not applied yet: such a tab gets nothing of this holder (no look, no state); YEAR's next re-bind of it comes
      // through here again (spec 9).
      if (holderOf(conn) !== holderId) return;
      const e = entryOf(conn);
      e.holderId = holderId;
      relook(conn, holderId);
      // An identity change is a join (H2), run once per (socket, holder), the lock on a socket that joined already;
      // inside a YEAR transaction (a merge rebind) it waits for the commit, like every other write of ECON's outside a
      // hook. The state is pushed once, and only after a join (or lock) that succeeded; a failed one
      // pushes nothing, and the socket's frames answer `retired` until a join succeeds.
      const go = () => {
        if (closed || holderOf(conn) !== holderId || !entered(conn, holderId)) return;
        if (reason === 'account_merged') pushState(holderId);
        else pushState(holderId, conn);
      };
      if (yearStore.db.isTransaction) queueMicrotask(go); else go();
    }
    if (prev != null && prev !== holderId) leftHolder(prev, conn);
  }

  /**
   * A connection left `holderId` (close, sign-out, switch): with no other live tab on it that joined it (the
   * tick counts only those), its arrivals are void.
   */
  function leftHolder(holderId, conn) {
    const others = year.connsOfHolder(holderId)
      .filter((c) => c !== conn && !unusable(c) && holderOf(c) === holderId && joinedTo(c, holderId));
    if (!others.length) clearArrivals(holderId);
  }

  /**
   * Clear arrived_at on a holder's open study tasks (all holders for null): a dwell only counts while a connection of
   * the holder stays at the place. Through the store's clearArrivedInTx, in one transaction (deferred to a microtask
   * when called inside one of YEAR's).
   */
  function clearArrivals(holderId) {
    if (yearStore.db.isTransaction) { queueMicrotask(() => { if (!closed) clearArrivals(holderId); }); return; }
    try {
      const rows = holderId == null
        ? yearStore.db.prepare('SELECT holder, seq FROM econ_tasks WHERE arrived_at IS NOT NULL').all()
        : yearStore.db.prepare('SELECT holder, seq FROM econ_tasks WHERE holder = ? AND arrived_at IS NOT NULL').all(holderId);
      if (!rows.length) return;
      yearStore.tx(() => {
        for (const r of rows) store.clearArrivedInTx(Number(r.holder), Number(r.seq));
      });
    } catch (err) {
      log('econ_err', { where: 'clear_arrivals', err: String(err?.message || err) });
    }
  }

  // ---- tick: task arrival (1 Hz) and the Joe prompt ----

  function stepHolder(holderId, list, t) {
    const open = store.openTasks(holderId);
    if (!open.length) return;
    const ops = [];
    for (const d of open) {
      const r = taskById(d.defId)?.r ?? 30;
      const here = list.some((c) => year.footCheck(c, d.place, r)?.ok);
      // A server clock set back: an arrival or a creation later than now is moved to now, in the same tick
      // that records an arrival, so the dwell of a player who stays counts from that tick and the claim opens exactly
      // TASK_DWELL_MS later (store claimTaskBody: from max(arrival, creation)).
      if (here && d.arrivedAt == null) {
        ops.push(['arrive', d.seq]);
        if (d.created > t) ops.push(['clamp', d.seq]);
      } else if (!here && d.arrivedAt != null) ops.push(['leave', d.seq]);
      else if (here && (d.arrivedAt > t || d.created > t)) ops.push(['clamp', d.seq]);
    }
    if (!ops.length) return;
    yearStore.tx(() => {
      for (const [op, seq] of ops) {
        if (op === 'arrive') store.markArrivedInTx(holderId, seq, t);
        else if (op === 'clamp') store.clampTaskTimesInTx(holderId, seq, t);
        else store.clearArrivedInTx(holderId, seq);
      }
    });
  }

  /** Listing expiry with the market module off (ECON_MARKET unset): items back to the bag or Pending (spec 7.2). */
  function expireCore(t) {
    lastExpiryAt = t;
    try {
      const r = yearStore.tx(() => store.expireDueInTx(t));
      const sellers = new Set((r?.expired || []).map((e) => e.seller));
      if (sellers.size) log('econ_expire', { listings: r.expired.length, market: false });
      for (const h of sellers) pushState(h);
      return r?.expired?.length || 0;
    } catch (err) {
      log('econ_err', { where: 'expire', err: String(err?.message || err) });
      return -1;
    }
  }

  function onTick(t) {
    if (closed) return;
    if (t - lastTickAt < TICK_EVERY_MS && t >= lastTickAt) return;
    lastTickAt = t;
    if (!market && (t - lastExpiryAt >= EXPIRY_EVERY_MS || t < lastExpiryAt)) { expireCore(t); refreshReadonly(); }
    const byHolder = new Map();
    const timed = new Set();
    let dayNow = null;
    for (const [id, e] of [...conns]) {
      const c = e.conn;
      if (!c || c.closing || c.closed || hub.conns.get(id) !== c) { conns.delete(id); continue; }
      e.holderId = year.holderIdOf(c); // what YEAR has bound (kept for leftHolder when YEAR re-binds)
      const holderId = holderOf(c); // acted on only while it matches the connection's sign-in
      // A socket counts for its holder's tasks (arrivals, the Joe push) only once it joined that holder
      // (joinedTo, the same test as every frame and push: wrapped and joined).
      if (holderId == null || unusable(c) || !joinedTo(c, holderId)) continue;
      if (!byHolder.has(holderId)) byHolder.set(holderId, []);
      byHolder.get(holderId).push(c);
      // A value of its last state changed with time alone (the Reno day: rack, counterLeft, bonusLeft,
      // listingsLeft; taskReadyAt passed; a new account old enough to list), or the clock went back: a new state.
      if (e.stateAt !== undefined) {
        if (dayNow === null) dayNow = renoDayKey(t);
        if (e.stateDay !== dayNow || t >= e.timeEdge || t < e.stateAt) timed.add(holderId);
      }
      if (e.wrapped) {
        const j = atJoe(c);
        if (j !== e.atJoe) pushState(holderId, c);
      }
    }
    for (const [holderId, list] of byHolder) {
      try { stepHolder(holderId, list, t); } catch (err) {
        log('econ_err', { where: 'tick', holder: holderId, err: String(err?.message || err) });
      }
    }
    for (const holderId of timed) pushState(holderId); // each joined tab; one push per change

    // A holder seen last tick with no live connection now (closed, signed out, stale) loses its arrivals.
    for (const id of present) if (!byHolder.has(id)) clearArrivals(id);
    present = new Set(byHolder.keys());
    for (const id of [...holders.keys()]) if (!byHolder.has(id)) holders.delete(id);
  }

  // ---- start-up: grandfather pass, reconciles, invariants ----

  /** Every course under way now (a session of a live holder, the course not completed): what the pass enrols. */
  function coursesUnderWay() {
    return yearStore.db.prepare(`
      SELECT s.holder AS holderId, s.course_id AS courseId FROM course_sessions s JOIN holders h ON h.id = s.holder
      WHERE h.merged_into IS NULL AND NOT EXISTS (
        SELECT 1 FROM course_completions c WHERE c.holder = s.holder AND c.course_id = s.course_id)
      GROUP BY s.holder, s.course_id ORDER BY s.holder, s.course_id`).all()
      .map((r) => ({ holderId: Number(r.holderId), courseId: r.courseId }));
  }

  /**
   * The grandfather pass (spec 6.6) in the caller's transaction, when the gate is on and gate_on_at is not recorded:
   * every course under way at this moment, read in the same transaction. -> the pass result, or null
   */
  function grandfatherInTx() {
    if (!bookGate || store.meta('gate_on_at')) return null;
    const rows = coursesUnderWay();
    const r = store.grandfatherPassInTx(rows);
    if (r?.ok === false) throw new Error(`grandfather pass refused: ${r.code}`);
    if (r?.ran) r.holders = [...new Set(rows.map((x) => x.holderId))];
    return r;
  }


  /**
   * ECON rows of holders YEAR no longer has (guests pruned while ECON was not attached). Not one transaction: the three
   * marker sweeps (econ_merged, econ_course_baseline, econ_grandfather, econ_launch_starter) are separate idempotent statements, then every
   * orphan's forgetInTx runs in one tx. A failure between them leaves only rows the next boot sweeps again.
   */
  function forgetOrphans() {
    const tables = ['econ_wallet', 'econ_items', 'econ_passes', 'econ_enrol', 'econ_tasks', 'econ_ledger', 'econ_requests', 'econ_ip',
      'econ_progress', 'econ_guide'];
    const union = tables.map((tb) => `SELECT holder FROM ${tb}`).join(' UNION ');
    const ids = yearStore.db.prepare(`SELECT holder FROM (${union}) WHERE holder NOT IN (SELECT id FROM holders)`).all()
      .map((r) => Number(r.holder));
    yearStore.db.prepare('DELETE FROM econ_merged WHERE guest NOT IN (SELECT id FROM holders)').run();
    yearStore.db.prepare('DELETE FROM econ_course_baseline WHERE holder NOT IN (SELECT id FROM holders)').run();
    yearStore.db.prepare('DELETE FROM econ_grandfather WHERE holder NOT IN (SELECT id FROM holders)').run();
    yearStore.db.prepare('DELETE FROM econ_launch_starter WHERE holder NOT IN (SELECT id FROM holders)').run();
    if (!ids.length) return 0;
    yearStore.tx(() => { for (const id of ids) store.forgetInTx(id); });
    log('econ_reconcile', { orphans: ids.length });
    return ids.length;
  }

  /**
   * Fail-closed reconcile with chat: a YEAR account is forgotten (through YEAR, ECON hook included) only when chat holds
   * explicit evidence of its deletion: an `account_delete` audit row (chat deletes the account row itself) or an
   * account row with `deleted` set (a mark kept by a sanction or a hunt hold), and the pid is not live again. A pid
   * chat has no trace of is only counted (`econ_reconcile_missing`), never forgotten. ECON's own cap: an empty chat
   * accounts table while YEAR has accounts, or more than max(10, 2 %) of YEAR's accounts to forget, makes this pass
   * forget nothing, log `econ_reconcile_refused` and put the market in read-only mode. The cap covers only this pass:
   * chat's own reconcileYear (server/chat, run at boot after attachEcon) still forgets every pid with deletion
   * evidence, through YEAR's forget and so through forgetInTx; it skips live accounts and does nothing on an empty chat.
   */
  function reconcileWithChat() {
    // YEAR's accounts first: with none there is nothing chat could say (no account can trade), so the run is complete
    // and clean. With any, chat must be there; without it the result is null and the boot hold stays.
    const pids = yearStore.db.prepare("SELECT pid FROM holders WHERE kind = 'account' AND merged_into IS NULL").all()
      .map((r) => r.pid).filter((p) => typeof p === 'string');
    if (!pids.length) return { forgotten: [], missing: 0 };
    const cs = opts.chatStore || hub.chat?._internals?.store;
    if (typeof cs?.accountStatus !== 'function' || !cs.db || typeof year.forget !== 'function') return null;
    const evidence = new Set();
    for (const d of typeof cs.deletedPids === 'function' ? cs.deletedPids(0) : []) if (typeof d?.pid === 'string') evidence.add(d.pid);
    for (const r of cs.db.prepare('SELECT pid FROM accounts WHERE deleted IS NOT NULL').all()) evidence.add(r.pid);
    const chatAccounts = Number(cs.db.prepare('SELECT COUNT(*) AS n FROM accounts').get().n);
    const candidates = [];
    let missing = 0;
    for (const pid of pids) {
      if (cs.accountStatus(pid) === 'live') continue;
      if (evidence.has(pid)) candidates.push(pid);
      else missing++;
    }
    if (missing) log('econ_reconcile_missing', { count: missing });
    const cap = Math.max(10, Math.floor(pids.length * 0.02));
    if (chatAccounts === 0 || candidates.length > cap) {
      raiseReadonly('reconcile');
      log('econ_reconcile_refused', { yearAccounts: pids.length, chatAccounts, candidates: candidates.length, cap });
      return { forgotten: [], missing, refused: true };
    }
    const forgotten = [];
    for (const pid of candidates) if (year.forget(pid)) forgotten.push(pid);
    if (forgotten.length) log('econ_reconcile', { accounts: forgotten.length });
    return { forgotten, missing };
  }

  /**
   * The market's read-only flag (spec 8.1 / 10), in memory only, on this api (so it holds with ECON_MARKET
   * off too); nothing of it is stored, and a restart reruns the start-up reconcile and the invariant scan.
   * - When a flag is raised, ECON reads econ_meta market_mode_seq right then (holdSeq). A sweep (refreshReadonly) lifts
   *   any ECON flag once market_mode_seq is above holdSeq (an admin's `econ market on` given after the flag),
   *   market_mode is 'on' and the invariants are clean.
   * - 'invariant' (a scan found a problem) also clears at the next clean scan. If holdSeq could not be read, the next
   *   sweep reads it (never guessed as 0).
   * - 'reconcile' (the start-up reconcile with chat refused) is a hold: it reads holdSeq whenever it is raised, and
   *   it clears only by the sweep rule above. If that read fails, the hold stays until a restart (fail closed). A
   *   reconcile hold is never downgraded to an invariant flag.
   * The admin's own `econ market readonly` is econ_meta market_mode, separate; it stays until the admin sets `on`.
   */
  let holdSeq = null;
  let holdStuck = false; // a reconcile hold whose admin sequence could not be read: until a restart
  function latchSeq(where) {
    try {
      const v = Number(store.meta('market_mode_seq') || 0);
      holdSeq = Number.isSafeInteger(v) ? v : null;
    } catch (err) {
      holdSeq = null;
      log('econ_err', { where, err: String(err?.message || err) });
    }
  }

  function raiseReadonly(by) {
    if (by === 'reconcile') {
      // A hold already stuck in this process (its admin sequence could not be read) stays stuck until a restart.
      if (!holdStuck) {
        latchSeq('readonly_hold_seq');
        holdStuck = holdSeq === null;
      }
    } else if (!api.marketReadonly) {
      latchSeq('readonly_flag_seq');
    }
    if (api.marketReadonlyBy !== 'reconcile') api.marketReadonlyBy = by;
    api.marketReadonly = true;
    market?.noteReadonly();
  }

  function clearReadonly(why) {
    api.marketReadonly = false;
    api.marketReadonlyBy = null;
    holdSeq = null;
    holdStuck = false;
    log('econ_market_mode', { cleared: why });
    market?.noteCleared();
  }

  /**
   * A sweep (the market's, or once a minute from the tick when the market switch is off): lifts an ECON flag after an
   * admin's `econ market on` given after it was raised, once the invariants are clean (spec 8.1).
   */
  function refreshReadonly() {
    if (closed) return;
    if (!api.marketReadonly) { holdSeq = null; holdStuck = false; return; }
    if (holdSeq === null) {
      if (!holdStuck) latchSeq('readonly_flag_seq');
      return;
    }
    let seq, stored;
    try { seq = Number(store.meta('market_mode_seq') || 0); stored = store.meta('market_mode'); } catch { return; }
    if (!(seq > holdSeq) || stored !== 'on') return;
    let problems;
    try { problems = store.checkInvariants(); } catch (err) { problems = [{ type: 'check_failed', err: String(err?.message || err) }]; }
    // Still dirty: the flag stays, and the admin step is kept, so the first clean sweep after the fix lifts it.
    if (problems.length) { log('econ_invariant', { where: 'hold_clear', count: problems.length }); return; }
    clearReadonly('admin');
  }

  function checkInvariants(where) {
    let problems = [];
    try { problems = store.checkInvariants(); } catch (err) {
      problems = [{ type: 'check_failed', err: String(err?.message || err) }];
    }
    if (problems.length) {
      stats.invariantProblems += problems.length;
      raiseReadonly('invariant');
      log('econ_invariant', { where, count: problems.length, first: problems.slice(0, 5) });
    } else if (api.marketReadonly && api.marketReadonlyBy === 'invariant') {
      clearReadonly('invariant_clean');
    }
    return problems;
  }

  function broadcastCfg() { for (const e of conns.values()) if (e.wrapped) send(e.conn, cfgMsg()); }

  function hourly() {
    if (closed) return;
    // The grandfather pass commits with the attach or the attach holds: nothing to retry here.
    checkInvariants('hourly');
    try { store.pruneRequests(); } catch (err) { log('econ_err', { where: 'pruneRequests', err: String(err?.message || err) }); }
    try { store.pruneIp(); } catch (err) { log('econ_err', { where: 'pruneIp', err: String(err?.message || err) }); }
  }

  /**
   * After the attach committed: every other durable or periodic job of ECON's starts here and never
   * before, each on its own and best effort (a failure is logged; the attach has completed and stays attached). The
   * orphan and chat sweeps, the arrival reset, the start-up invariant scan, the market's first sweep and its timer (or
   * the core expiry), and the hourly timer: none of them runs while ECON is held or before an attach completes.
   */
  function completed(launch) {
    const step = (where, fn) => { try { fn(); } catch (err) { log('econ_err', { where, err: String(err?.message || err) }); } };
    // YEAR's guest prune (the start-up prune ECON_ENABLED=1 deferred, and the attach's own) runs here,
    // in its own transaction with ECON's forgetInTx in it; YEAR clears its owed start-up prune only once it committed.
    // A prune that fails is logged by YEAR (year_prune_err) and stays owed; YEAR's hourly prune retries it.
    step('year_prune', () => { if (typeof year.pruneNow === 'function') year.pruneNow(); });
    step('launch_log', () => {
      if (launch.launch?.ran) log('econ_launch', { at: launch.launch.at });
      if (launch.grand) log('econ_grandfather', { ran: !!launch.grand.ran, rows: launch.grand.count || 0 });
      if (launch.progress?.ran) {
        const p = launch.progress;
        log('econ_progress_launch', { holders: p.holders, passesConverted: p.passesConverted, passesRefunded: p.passesRefunded, completed: p.completed });
      }
      if (launch.due?.completed) log('econ_completed_due', { completed: launch.due.completed });
    });
    step('orphans', () => forgetOrphans());
    // Fail closed: any exception in the reconcile (reading chat's deletion evidence, its accounts, a forget)
    // raises the reconcile hold, as a refusal does; the market opens only after a clean reconcile (spec 8.1).
    // The boot hold (api.marketReadonly starts true, owner 'reconcile'): its admin sequence is read now, before anything
    // is served. Only a reconcile that completed and returned clean clears it. Chat unavailable (no chat
    // store, chat's database failed to open: reconcileWithChat returns null), a refusal or an exception leave it held;
    // after that only the hold rule lifts it (a later econ market on and a clean sweep, spec 8.1).
    step('readonly_hold_seq', () => { latchSeq('readonly_hold_seq'); holdStuck = holdSeq === null; });
    try {
      const r = reconcileWithChat();
      if (r && r.refused !== true) {
        api.reconcileResult = r;
        clearReadonly('reconcile_clean');
      } else if (!r) {
        api.reconcileResult = { forgotten: [], missing: 0, refused: true, reason: 'chat_unavailable' };
        log('econ_reconcile_refused', { reason: 'chat_unavailable' });
      } else {
        api.reconcileResult = r;
      }
    } catch (err) {
      const msg = String(err?.message || err);
      log('econ_err', { where: 'reconcile', err: msg });
      api.reconcileResult = { forgotten: [], missing: 0, refused: true, error: msg };
      step('reconcile_hold', () => raiseReadonly('reconcile'));
      log('econ_reconcile_refused', { error: msg });
    }
    step('arrivals', () => clearArrivals(null)); // arrivals from before a restart never count
    step('invariants', () => checkInvariants('start'));
    step('market_start', () => market?.start());
    if (!market) step('expire', () => expireCore(now()));
    step('hourly', () => { hourlyTimer = setInterval(hourly, HOURLY_MS); hourlyTimer.unref?.(); });
    step('loaded_log', () => log('econ_loaded', { on: true, book: bookGate, market: market ? market.mode() : false, ...(firstClassOn ? { firstClass: true } : {}) }));
    if (firstClassAsked && !firstClassOn) step('first_class_log', () => log('econ_first_class_off', { msg: 'FIRST_CLASS=1 ignored: needs the books rule (ECON_BOOK_GATE=1 is set)' }));
    if (bookGate) step('legacy_log', () => log('econ_legacy_gate', { msg: 'ECON_BOOK_GATE=1: legacy ticket mode; not used by the release' }));
    heldMark(year, 'close', now());
  }

  /** hub.auth.onChange: a joined tab's student status changed; its state says so at once. */
  function onAuthChange(conn) {
    if (closed || !conn) return;
    try {
      const e = conns.get(conn.id);
      if (!e || e.conn !== conn || !e.wrapped) return;
      const holderId = holderOf(conn);
      if (holderId != null && e.joined === holderId) pushState(holderId, conn);
    } catch (err) { log('econ_err', { where: 'auth_change', err: String(err?.message || err) }); }
  }

  /** hub.chat.onEvent('unr_verified'): a live signed-in account verified @unr.edu; deliver pending UNR grants at once when UNR_CHEST=1. */
  function onChatEvent(ev, data) {
    if (closed || !unrChestOn || ev !== 'unr_verified') return;
    const conn = data?.conn;
    if (!conn || unusable(conn)) return;
    try {
      const holderId = holderOf(conn);
      if (holderId == null || !joinedTo(conn, holderId)) return;
      const out = {};
      if (join(holderId, { push: false, out }) && out.changed) pushState(holderId);
    } catch (err) { log('econ_err', { where: 'unr_verified', err: String(err?.message || err) }); }
  }

  let hourlyTimer = null;
  const api = {
    /** Tests only. */
    // helloHolder: what an econ_hello frame does to its holder, without a socket (the lock, then the hello transaction);
    // the differential test drives sign-in orders with it. -> true when the holder was settled and the hello committed
    _internals: {
      clearArrivals, needInputs, expireCore, hourly, settled,
      helloHolder: (holderId) => join(holderId),
      /** The join step (H2), as a socket's first econ frame or adoption runs it. */
      join: (holderId) => join(holderId),
      /** The holder this socket has joined (K3's `joined`, wrapped sockets only), or null. */
      joinedOf: (conn) => { const e = conn ? conns.get(conn.id) : null; return e && e.conn === conn && e.wrapped ? e.joined ?? null : null; },
    },
    store,
    stats,
    bookGate,
    firstClassOn,
    // Every boot starts held (spec 8.1): only a start-up reconcile that runs to completion and returns clean
    // clears it (below); chat unavailable, a refusal or an exception leave it held.
    marketReadonly: true,
    /** Who raised marketReadonly: 'invariant' | 'reconcile' | null (see raiseReadonly). */
    marketReadonlyBy: 'reconcile',
    /** The market sweep calls this (spec 8.1): lifts a reconcile hold after a later `econ market on` and clean invariants. */
    refreshReadonly: () => refreshReadonly(),
    reconcileResult: null,
    /** For tests and the admin report: the invariant problems right now (also flips marketReadonly when not empty). */
    checkInvariants: () => checkInvariants('call'),
    /**
     * For another module that keeps things per holder (the Broom Master, server/broom): the holder of this connection's
     * current sign-in, by the rule every econ frame is answered under (holderOf), or null.
     */
    holderFor: (conn) => (closed ? null : holderOf(conn)),
    /**
     * That module's one way to spend: what an econ action frame gets, in the same order (the holder of the current
     * sign-in, the join step or the lock, the holder's rate bucket, then withRequest: a req that already committed
     * returns its stored result and runs nothing). fn(holderId, spend) runs inside the request's transaction and
     * savepoint; spend(silver, note) is store.spendInTx for this holder. A result that is not ok rolls back everything
     * fn wrote. Never throws. -> fn's result, or { ok: false, code }
     */
    spendFor(conn, req, fn) {
      if (closed || typeof fn !== 'function' || !validReq(req)) return fail('bad_args');
      const holderId = holderOf(conn);
      if (holderId == null || !entered(conn, holderId)) return fail('retired');
      if (visitorLocked(conn, holderId)) return fail('visitor'); // PLAY_FIRST
      if (!holderRt(holderId).bucket.take(now())) { stats.rate++; return fail('rate'); }
      let r;
      try {
        r = store.withRequest(holderId, req, () => fn(holderId, (silver, note) => store.spendInTx(holderId, silver, { note })));
      } catch (err) {
        log('econ_err', { id: conn.id, msg: 'spend', err: String(err?.message || err) });
        return fail('internal');
      }
      if (r?.ok) pushState(holderId);
      return r && typeof r === 'object' ? r : fail('internal');
    },
    /**
     * SEASON (server/season/index.js): pay the Wolf Bucks of a Christmas Gift to this connection's holder, which must be
     * the signed-in account `pid` (the join step runs here if this socket has not run it, as for any request). Once per
     * holder and note (the store); the holder's tabs get the usual state push. -> { ok: true, granted, silver } | { ok: false, code }
     */
    seasonGift(conn, pid, silver, note) {
      if (closed || typeof pid !== 'string' || !pid || conn?.account?.pid !== pid) return fail('retired');
      const holderId = holderOf(conn);
      if (holderId == null) return fail('retired');
      const who = store.holderIdentity(holderId);
      if (!who || who.retired || who.kind !== 'account' || who.pid !== pid || !entered(conn, holderId)) return fail('retired');
      const r = store.seasonGift(holderId, silver, note);
      if (!r || r.ok !== true) return r || fail('internal');
      if (r.granted) pushState(holderId);
      return { ok: true, granted: r.granted, silver: r.silver };
    },
    // PETS (server/pets): economy store handle, stall place test, hook registration and idempotent request runner.
    store,
    setPetHooks(hooks) {
      petHooks = hooks && typeof hooks === 'object' ? hooks : null;
      const off = store.setPetHooks(petHooks);
      return () => { if (petHooks === hooks) petHooks = null; off(); };
    },
    atPetStall: (conn) => !closed && (atMarket(conn).ok || atJoe(conn)),
    // SNOW GOLEM (server/golem): its own hook slot (never the pets' one), and its reward write (store.golemRewardInTx,
    // inside the Golem's per-holder transaction). The Golem pushes state and syncYear itself after each commit.
    setGolemHooks(hooks) {
      golemHooks = hooks && typeof hooks === 'object' ? hooks : null;
      const off = store.setGolemHooks(golemHooks);
      return () => { if (golemHooks === hooks) golemHooks = null; off(); };
    },
    golemRewardInTx: (holderId, opts) => store.golemRewardInTx(holderId, opts),
    pushState: (holderId) => { if (!closed) pushState(holderId); },
    syncYear: (holderId, reason = 'pet_bonus') => {
      if (!closed) year.syncHolder?.(holderId, reason, (c) => holderOf(c) === holderId);
    },
    runPetRequest(conn, req, fn, after) {
      const storeReq = typeof req === 'string' && req.startsWith('pet:') ? 'pet_' + req.slice(4) : req;
      if (closed || typeof fn !== 'function' || !validReq(storeReq)) return { result: fail('bad_args'), replay: false, holderId: null };
      const holderId = holderOf(conn);
      if (holderId == null || !entered(conn, holderId)) return { result: fail('retired'), replay: false, holderId: null };
      if (visitorLocked(conn, holderId)) return { result: fail('visitor'), replay: false, holderId }; // PLAY_FIRST
      let r;
      let ran = false;
      try {
        r = store.withRequest(holderId, storeReq, () => { ran = true; return fn(holderId); });
      } catch (err) {
        log('econ_err', { id: conn?.id, msg: 'pet_req', err: String(err?.message || err) });
        return { result: fail('internal'), replay: false, holderId };
      }
      const res = r && typeof r === 'object' ? r : fail('internal');
      if (res.ok) {
        if (typeof after === 'function') {
          try { after(res, { replay: !ran, holderId }); } catch (err) { log('econ_err', { id: conn?.id, msg: 'pet_after', err: String(err?.message || err) }); }
        }
        pushState(holderId);
      }
      return { result: res, replay: !ran, holderId };
    },
    /**
     * PROF_ERRANDS (server/errands): the module's hooks on this store ({ isActiveQuestItem, onMergeInTx }), or null to
     * clear them. Cleared again when ECON closes.
     */
    setErrandHooks(hooks) {
      if (closed) return false;
      store.setErrandHooks(hooks || null);
      return true;
    },
    /**
     * PROF_ERRANDS: the errands module's one way to write, in the order of spendFor: the holder of the current sign-in,
     * the join step or the lock, canStudy (skipped with allowVisitor, for an abandon), the holder's rate bucket, then
     * withRequest under ERRAND_REQ_PREFIX + req (a req that already committed returns its stored result and runs
     * nothing). fn({ holderId, now, store, yearStore }) runs inside the request's transaction and savepoint; a result
     * that is not ok rolls back everything fn wrote. On ok: the holder's tabs get econ_state, and YEAR's state when fn
     * ran now and granted XP. Never throws. -> fn's result (a replayed one included), or { ok: false, code }
     */
    errandAction(conn, req, fn, { allowVisitor = false } = {}) {
      if (closed || typeof fn !== 'function' || !validErrandReq(req)) return fail('bad_args');
      const holderId = holderOf(conn);
      if (holderId == null || !entered(conn, holderId)) return fail('retired');
      if (allowVisitor !== true && !canStudy(conn)) return fail('visitor');
      if (!holderRt(holderId).bucket.take(now())) { stats.rate++; return fail('rate'); }
      let ran = false;
      let r;
      try {
        r = store.withRequest(holderId, ERRAND_REQ_PREFIX + req, () => {
          ran = true;
          return fn({ holderId, now: now(), store, yearStore });
        });
      } catch (err) {
        log('econ_err', { id: conn.id, msg: 'errand', err: String(err?.message || err) });
        return fail('internal');
      }
      if (!r || typeof r !== 'object') return fail('internal');
      // A stored result that is not an errand's (an id another module wrote under this prefix): nothing is answered from it.
      if (r.ok === true && !ran && typeof r.act !== 'string') return fail('bad_req');
      if (r.ok === true) {
        pushState(holderId);
        if (ran && Number(r.xp) > 0) {
          try { year.syncHolder(holderId, 'errand', (c) => holderOf(c) === holderId); } catch (err) { log('econ_err', { where: 'errand_sync', err: String(err?.message || err) }); }
        }
      }
      return r;
    },
    // QUAD_FUN (server/quadfun): hook registration and the idempotent request runner of the attractions' WB sinks.
    setQuadFunHooks(hooks) {
      const h = hooks && typeof hooks === 'object' ? hooks : null;
      quadfunHooks = h;
      const off = store.setQuadFunHooks(h);
      return () => { if (quadfunHooks === h) quadfunHooks = null; off(); };
    },
    /**
     * One quadfun request: `req` is the client's id, bare or with QF_REQ_PREFIX ('qf:'); it is stored as 'qf_' + id
     * (valid under REQ_RE). Refused quadfun_off while the economy is held or closed. The holder rule, the join step, the
     * holder's action rate and the request table (a resend replays its stored answer, nothing runs twice) are the
     * economy's. On success: `after` (once, never on a replay), the holder's tabs get a state push and a YEAR sync.
     * -> { result, replay, holderId }
     */
    runQuadFunRequest(conn, req, fn, after) {
      if (closed || hub.econHeld) return { result: fail('quadfun_off'), replay: false, holderId: null };
      const raw = typeof req === 'string' && req.startsWith(QF_REQ_PREFIX) ? req.slice(QF_REQ_PREFIX.length) : req;
      const storeReq = validQuadFunReq(raw) ? `qf_${raw}` : null;
      if (typeof fn !== 'function' || !storeReq || !validReq(storeReq)) return { result: fail('bad_args'), replay: false, holderId: null };
      const holderId = holderOf(conn);
      if (holderId == null || !entered(conn, holderId)) return { result: fail('retired'), replay: false, holderId: null };
      if (visitorLocked(conn, holderId)) return { result: fail('visitor'), replay: false, holderId }; // PLAY_FIRST
      if (!holderRt(holderId).bucket.take(now())) { stats.rate++; return { result: fail('rate'), replay: false, holderId }; }
      let r;
      let ran = false;
      try {
        r = store.withRequest(holderId, storeReq, () => { ran = true; return fn(holderId); });
      } catch (err) {
        log('econ_err', { id: conn?.id, msg: 'qf_req', err: String(err?.message || err) });
        return { result: fail('internal'), replay: false, holderId };
      }
      const res = r && typeof r === 'object' ? r : fail('internal');
      if (res.ok) {
        if (ran && typeof after === 'function') {
          try { after(res, { replay: false, holderId }); } catch (err) { log('econ_err', { id: conn?.id, msg: 'qf_after', err: String(err?.message || err) }); }
        }
        pushState(holderId);
        try { year.syncHolder?.(holderId, 'quadfun', (c) => holderOf(c) === holderId); } catch (err) { log('econ_err', { msg: 'qf_sync', err: String(err?.message || err) }); }
      }
      return { result: res, replay: !ran, holderId };
    },
    close() {
      if (closed) return;
      closed = true;
      petHooks = null;
      try { store.setPetHooks(null); } catch { /* ignore */ }
      quadfunHooks = null;
      try { store.setQuadFunHooks(null); } catch { /* ignore */ }
      golemHooks = null;
      try { store.setGolemHooks(null); } catch { /* ignore */ }
      if (hourlyTimer) clearInterval(hourlyTimer);
      market?.close();
      unJoin();
      unTick();
      try { unAuth?.(); } catch { /* ignore */ }
      try { unChatEvent?.(); } catch { /* ignore */ }
      offHolder();
      try { store.setErrandHooks(null); } catch { /* ignore */ }
      try { year.econHooks(null, { prune: false }); } catch { /* ignore */ }
      try { store.detach(); } catch { /* ignore */ }
      unwrapAll();
      conns.clear();
      holders.clear();
      dirty.clear();
      relookAfter.clear();
      present.clear();
      if (hub.econ === api) hub.econ = null;
    },
  };

  function enrolledCourseForDept(holderId, deptId) {
    try { return enrolledOfDept(holderId, deptId)?.course?.id || null; } catch { return null; }
  }

  at.step = 'hooks';
  year.econHooks({
    canStart,
    // FIRST_CLASS: what YEAR advertises in year_cfg.firstClass (absent while the switch is not in force).
    ...(firstClassOn ? { firstClass: firstClassCfg(true) } : {}),
    // Books read decide course completion. The dormant book gate (ECON_BOOK_GATE, never set by a release)
    // keeps its own class-pass rules whole, YEAR's session-and-quest completion included, so it registers no book rule.
    store: {
      useInTx, onCourseCompletedInTx, onDeclaredInTx, onQuestDeedInTx, mergeInTx, forgetInTx, enrolledCourseForDept,
      ...(bookGate ? {} : { booksReadInTx }),
      // FIRST_CLASS: books read that pass a course (YEAR falls back to BOOKS_PER_COURSE without it).
      ...(firstClassOn ? { booksToPass: (courseId) => booksToPass(courseId, true) } : {}),
    },
  });
  // Installing the hooks writes nothing: YEAR's guest prune runs after the final commit (completed()).
  // The undo clears them without pruning, so a held or failed attach leaves YEAR's start-up prune owed (boot.js runs
  // it with econHooks(null) when ECON did not attach, as main does).
  undo.push(() => year.econHooks(null, { prune: false }));
  const offHolder = year.onHolderChange(onHolderChange);
  undo.push(offHolder);
  at.step = 'start';
  // The hub handlers go on now (registration writes nothing; the attach runs synchronously, so none of them runs before
  // it completed). ECON also hears a connection's student status change (a late @unr.edu verification under
  // STUDENT_GATE=1) and pushes `student` to that tab.
  const unJoin = hub.onJoin(onJoin);
  undo.push(unJoin);
  const unTick = hub.onTick(onTick);
  undo.push(unTick);
  const unAuth = typeof hub.auth?.onChange === 'function' ? hub.auth.onChange(onAuthChange) : () => {};
  undo.push(() => { try { unAuth?.(); } catch { /* ignore */ } });
  const unChatEvent = unrChestOn && typeof hub.chat?.onEvent === 'function' ? hub.chat.onEvent(onChatEvent) : () => {};
  undo.push(() => { try { unChatEvent?.(); } catch { /* ignore */ } });
  api.market = market;
  undo.push(() => market?.close());

  // The attach's final commit is its last step that can fail. One transaction: the
  // launch snapshot (the first attach that gets here launches ECON) and the grandfather pass with gate_on_at (every
  // course under way at this moment). A failure anywhere above leaves neither written, so a later attach takes both
  // then; this one failing rolls back whole and holds ECON like any other attach failure. What is needed afterwards
  // (the launch time) comes out of the transaction; nothing after it reads the database in a way that can fail the
  // attach.
  at.step = 'launch';
  // The launch pass of books read per course (the session snapshot once behind progress_launch_at, the class
  // passes still held converted at every attach) and the completion of courses at 20 books that YEAR has not completed
  // (a merge replayed while ECON was off) run in this transaction too, after the hooks are installed (YEAR's completion
  // uses ECON's rule): a failure holds ECON like any other attach failure. The legacy ticket mode (ECON_BOOK_GATE=1)
  // runs neither: the books rule stays inert under it, and the first attach without it runs both.
  const launch = yearStore.tx(() => {
    const out = { launch: store.launchInTx(), grand: grandfatherInTx() };
    const p = bookGate ? { ok: true, ran: false, legacy: true } : store.progressLaunchInTx();
    if (p?.ok === false) throw new Error(`progress launch refused: ${p.code}`);
    const d = bookGate ? { ok: true, completed: 0 } : store.completeDueInTx();
    if (d?.ok === false) throw new Error(`completion sweep refused: ${d.code}`);
    out.progress = p;
    out.due = d;
    return out;
  });
  try { completed(launch); } catch (err) { log('econ_err', { where: 'after_attach', err: String(err?.message || err) }); }
  hub.econ = api;
  // Only now are the open sockets told. onJoin isolates each one (a failure is logged for that socket and
  // touches no other).
  for (const c of [...hub.conns.values()]) onJoin(c);
  return api;
}
