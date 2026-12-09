// ECON client controller: econ_cfg / econ_state / econ_result, request ids and retries. Pure JS (no DOM, no THREE) so
// node --test can drive it with a fake net. Spec: docs/designs/econ-books-market.md section 9.
//
// Rules this file keeps:
// - econ_hello goes out only after YEAR's year_state has arrived (the server needs the holder), again on every
//   reconnect, and again when YEAR re-binds the socket to another holder (a sign-in, sign-out or account switch: the
//   new holder's catch-ups run on its hello). Never while econ_cfg said on:false.
// - `retired` (spec 9): the holder was merged away, or the link signed in or out and YEAR has not re-bound yet. Its
//   own sentence; the action is answered, so nothing stays pending, and the hello after YEAR's re-bind recovers.
// - the lock (spec 10): while the holder owes ECON work the server cannot settle, every econ frame is answered
//   `retired` and a hello gets no state. So a hello that brings no econ_state, and a `retired` answer, start a quiet
//   wait: econ_hello again after 3, 6, 12, 24, then every 30 s on the same socket, until an econ_state comes (the lock
//   has ended: that hello settled the holder and its state follows) or the socket, the holder or ECON goes.
// - econ_state is applied only while the socket is online and only with a rev above the last one of this socket
//   (rev counts per socket, across sign-in and merge; a new socket starts over).
// - every mutating message carries a fresh req, never reused for another action. An unanswered action lives only as
//   long as its socket and its holder: nothing is ever resent on a new socket (the server is authoritative, and the
//   econ_state after the next hello shows whether it happened), and every unanswered action is dropped when the socket
//   closes or another holder speaks on it (a kind change, a YEAR reason in HOLDER_REASONS, a sign-out or another
//   account at the link). A double click on one socket is covered by the per-key busy rule and the server's req store.
// - CI3-2: an action's key stays busy (its button disabled, the same action not sent again) until its econ_result
//   comes, its socket closes, or the identity resets. Time alone never frees it. An action unanswered for BUSY_MS
//   starts the settle path: econ_hello again (then every BUSY_MS while one is still unanswered), and the econ_state
//   that answers a hello sent after the action frees it (the server handles a socket's frames in order, so that state
//   already shows what the action did). `pending` and `isBusy` read the same entries: they are freed together.
// - an econ_result is shown only for a req still unanswered here: a late answer for a dropped action is ignored.
import { DEPARTMENT_IDS, validCourseId } from '../../shared/academics.js';
import { BOOKS_PER_COURSE, validMarketKinds, validReq } from '../../shared/econ.js';
import { WEAR_SLOT_IDS } from '../../shared/econ-season.js';

const REQ_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-'; // 64: one byte & 63 per char
export const REQ_LEN = 16;
export const BUSY_MS = 10_000; // CI3-2: an action unanswered this long starts the settle path (a hello, then every BUSY_MS)
export const HELLO_RETRY_MS = [3000, 6000, 12000, 24000, 30000]; // the lock's wait (spec 10): hello again, then every 30 s
export const REBIND_FALLBACK_MS = 2000; // CI1 (ii): an auth change's wait ends at the latest after this, if YEAR has not re-bound

const PLACES = new Set(['bag', 'pending', 'worn', 'listed']);
// market reads (econ_mkt_query / _mine / _history): at most 2 a second (the server's read bucket); a page is served
// from the cache while it is younger than PAGE_TTL_MS unless the caller forces a fresh one
export const READ_GAP_MS = 500;
export const PAGE_TTL_MS = 20_000;
const QUERY_WAIT_MS = 10_000; // a query unanswered this long is taken as dropped
const MKT_WHY = new Set(['signed_in_only', 'level_required', 'account_too_new', 'tasks_required', 'visitor']);
const MKT_CATS = new Set(['book', 'wear', 'pet']);
const WEAR_SLOTS = new Set(WEAR_SLOT_IDS); // WARDROBE: every slot of shared/econ-season.js ('hands' is new)

/**
 * WARDROBE: econ_cfg.wardrobe ({ sale, endsAt, now }: the server's sale state and clock) as the client keeps it, or
 * null when the server sends none (its switch is off). skewMs: server time minus this device's time at arrival, so a
 * countdown never reads the device's clock alone.
 */
export function wardrobeCfg(w, nowMs) {
  if (!w || typeof w !== 'object') return null;
  const endsAt = num(w.endsAt), at = num(w.now);
  if (!Number.isFinite(endsAt) || !Number.isFinite(at)) return null;
  return { sale: w.sale === true, endsAt, skewMs: Number.isFinite(nowMs) ? at - nowMs : 0 };
}

function defaultRandomBytes(n) {
  const a = new Uint8Array(n);
  globalThis.crypto.getRandomValues(a);
  return a;
}

/** A fresh request id: 16 characters of [A-Za-z0-9_-]. */
export function makeReq(randomBytes = defaultRandomBytes) {
  const b = randomBytes(REQ_LEN);
  let s = '';
  for (let i = 0; i < REQ_LEN; i++) s += REQ_CHARS[b[i] & 63];
  return s;
}

// A number from a frame, never a throw: an object (Number() of { valueOf: 1, toString: 1 } throws a TypeError) or a
// symbol reads as NaN; any other value as Number() reads it
export const num = (v) => (v !== null && (typeof v === 'object' || typeof v === 'function' || typeof v === 'symbol') ? NaN : Number(v));
const int = (v, min = 0, fallback = 0) => {
  const n = num(v);
  return Number.isFinite(n) ? Math.max(min, Math.floor(n)) : fallback;
};
const str = (v, max = 120) => (typeof v === 'string' ? v.slice(0, max) : '');
const itemId = (v) => (typeof v === 'string' && v ? v.slice(0, 64) : Number.isInteger(v) ? v : null);

/** Server econ_state → a clean object the UI can trust (unknown fields dropped, numbers clamped). */
export function normalizeState(m, opts = null) {
  const catalogOpts = opts && typeof opts === 'object' ? opts : undefined;
  const items = [];
  for (const it of Array.isArray(m?.items) ? m.items : []) {
    const id = itemId(it?.id);
    if (id == null || typeof it.kind !== 'string' || !it.kind) continue;
    items.push({
      id,
      kind: it.kind.slice(0, 64),
      qty: int(it.qty, 1, 1),
      bound: it.bound === true || it.bound === 1,
      place: PLACES.has(it.place) ? it.place : 'bag',
      slot: Number.isInteger(it.slot) && it.slot >= 0 ? it.slot : null,
      wearSlot: WEAR_SLOTS.has(it.wearSlot) ? it.wearSlot : null,
    });
  }
  const passes = {};
  if (m?.passes && typeof m.passes === 'object') {
    for (const d of DEPARTMENT_IDS) if (int(m.passes[d]) > 0) passes[d] = int(m.passes[d]);
  }
  const enrol = [];
  for (const e of Array.isArray(m?.enrol) ? m.enrol : []) {
    const courseId = validCourseId(e?.courseId, catalogOpts);
    if (!courseId || enrol.some((x) => x.courseId === courseId)) continue;
    enrol.push({ courseId, grandfathered: e.grandfathered === true || e.grandfathered === 1, sessionsLeft: int(e.sessionsLeft) });
  }
  // the open study tasks (spec 9, v3 D9): up to 3, each claimed by its taskId (the holder's task seq: a positive
  // integer that never repeats); a claimed one is replaced by a new one in the next econ_state
  const tasks = [];
  for (const d of Array.isArray(m?.tasks) ? m.tasks : []) {
    if (!Number.isInteger(d?.taskId) || d.taskId <= 0 || tasks.some((x) => x.taskId === d.taskId)) continue;
    tasks.push({
      taskId: d.taskId,
      deptId: DEPARTMENT_IDS.includes(d.deptId) ? d.deptId : null,
      place: str(d.place, 120),
      text: str(d.text, 160),
    });
  }
  tasks.sort((a, b) => a.taskId - b.taskId);
  const lsc = num(m?.lastSessionChest);
  // books read per course (the books rule): only a server that sends the bar list has it; before that frame, or from a
  // server without it, `books` is false and no bar, Read dialog or guide shows (fail closed)
  const books = Array.isArray(m?.courses);
  const perCourse = int(m?.booksPerCourse, 1, BOOKS_PER_COURSE);
  const progress = {};
  if (m?.progress && typeof m.progress === 'object' && !Array.isArray(m.progress)) {
    for (const [k, v] of Object.entries(m.progress)) {
      const courseId = validCourseId(k, catalogOpts);
      if (courseId) progress[courseId] = Math.min(perCourse, int(v));
    }
  }
  const courses = [];
  for (const c of books ? m.courses : []) {
    const courseId = validCourseId(c?.courseId, catalogOpts);
    if (!courseId || courses.some((x) => x.courseId === courseId)) continue;
    courses.push({ courseId, books: Math.min(perCourse, int(c.books)), target: c.target === true });
    if (courses.length >= 200) break;
  }
  const llb = m?.lastLessonBooks;
  const llbId = num(llb?.id);
  const lastLessonBooks = llb && typeof llb === 'object' && Number.isInteger(llbId) && llbId > 0
    ? {
      id: llbId,
      kind: typeof llb.kind === 'string' ? llb.kind.slice(0, 64) : null,
      courseId: validCourseId(llb.courseId, catalogOpts),
      enrolled: validCourseId(llb.enrolled, catalogOpts),
    }
    : null;
  return {
    rev: typeof m?.rev === 'number' && Number.isFinite(m.rev) ? m.rev : 0,
    now: int(m?.now), // server time (ms) when the frame was built: caps.taskReadyAt is read against it, never the local clock
    student: m?.student !== false,
    silver: int(m?.silver),
    pages: Math.min(3, int(m?.pages, 1, 1)),
    items,
    passes,
    enrol,
    tasks: tasks.slice(0, 9),
    caps: { bonusLeft: int(m?.caps?.bonusLeft), counterLeft: int(m?.caps?.counterLeft), taskReadyAt: int(m?.caps?.taskReadyAt), listingsLeft: int(m?.caps?.listingsLeft) },
    lastSessionChest: Number.isInteger(lsc) && lsc > 0 ? lsc : null,
    mkt: { canList: m?.mkt?.canList === true, why: MKT_WHY.has(m?.mkt?.why) ? m.mkt.why : null },
    soldWhileAway: (Array.isArray(m?.soldWhileAway) ? m.soldWhileAway : []).map(normSale).filter(Boolean).slice(0, 50),
    rack: (Array.isArray(m?.rack) ? m.rack : []).filter((k) => typeof k === 'string').slice(0, 12),
    atJoe: m?.atJoe === true,
    books,
    booksPerCourse: perCourse,
    progress,
    courses,
    // the first-time guide: shown only while the server says it is not done (a frame without it: done, nothing shows)
    guide: { done: !(books && m?.guide && typeof m.guide === 'object' && m.guide.done === false) },
    lastLessonBooks,
  };
}

function normSale(x) {
  const listingId = itemId(x?.listingId);
  if (listingId == null || typeof x.kind !== 'string' || !x.kind) return null;
  return { listingId, kind: x.kind.slice(0, 64), qty: int(x.qty, 1, 1), gross: int(x.gross), tax: int(x.tax), at: int(x.at) };
}

/** econ_cfg.market: 'on' | 'readonly'; anything else (the server sends false) is 'off'. */
export function marketMode(v) {
  return v === 'on' || v === 'readonly' ? v : 'off';
}

/**
 * A market query as the server takes it: { cat?, kind?, dept?, kinds?, page }. kinds: exact item ids (a search the
 * client resolved; no free text goes), sent only when shared/econ.js validMarketKinds takes them, in one order.
 */
export function normQuery(q = {}) {
  const out = {};
  if (MKT_CATS.has(q.cat)) out.cat = q.cat;
  if (typeof q.kind === 'string' && q.kind) out.kind = q.kind.slice(0, 64);
  if (typeof q.dept === 'string' && q.dept) out.dept = q.dept.slice(0, 32);
  if (Array.isArray(q.kinds) && q.kinds.length) {
    const kinds = [...new Set(q.kinds.filter((k) => typeof k === 'string'))].sort();
    if (validMarketKinds(kinds)) out.kinds = kinds;
  }
  out.page = int(q.page);
  return out;
}
export const queryKey = (q) => { const n = normQuery(q); return `${n.cat || ''}|${n.kind || ''}|${n.dept || ''}|${(n.kinds || []).join(',')}|${n.page}`; };

/** econ_mkt_page / _mine / _hist → clean objects (no pids are expected; unknown fields dropped). */
export function normPage(m) {
  const rows = [];
  for (const r of Array.isArray(m?.rows) ? m.rows : []) {
    const id = itemId(r?.id);
    if (id == null || typeof r.kind !== 'string' || !r.kind) continue;
    rows.push({ id, kind: r.kind.slice(0, 64), qty: int(r.qty, 1, 1), unit: int(r.unit), sellerName: str(r.sellerName, 40), expires: int(r.expires), own: r.own === true });
  }
  const median = {};
  if (m?.median && typeof m.median === 'object') for (const [k, v] of Object.entries(m.median)) if (int(v) > 0) median[k.slice(0, 64)] = int(v);
  return { page: int(m?.page), total: int(m?.total), median, rows };
}
export function normMine(m) {
  const open = [];
  for (const r of Array.isArray(m?.open) ? m.open : []) {
    const id = itemId(r?.id);
    if (id == null || typeof r.kind !== 'string') continue;
    open.push({ id, kind: r.kind.slice(0, 64), qtyLeft: int(r.qtyLeft), qty: int(r.qty, 1, 1), unit: int(r.unit), created: int(r.created), expires: int(r.expires) });
  }
  const STATES = new Set(['sold', 'expired', 'cancelled', 'removed']);
  const recent = [];
  for (const r of Array.isArray(m?.recent) ? m.recent : []) {
    const id = itemId(r?.id);
    if (id == null || typeof r.kind !== 'string') continue;
    recent.push({ id, kind: r.kind.slice(0, 64), qty: int(r.qty, 1, 1), unit: int(r.unit), state: STATES.has(r.state) ? r.state : 'cancelled', closedAt: r.closedAt == null ? null : int(r.closedAt) });
  }
  return { open, recent: recent.slice(0, 20) };
}
export function normHist(m) {
  const rows = [];
  for (const r of Array.isArray(m?.rows) ? m.rows : []) {
    if (typeof r?.kind !== 'string') continue;
    rows.push({ at: int(r.at), kind: r.kind.slice(0, 64), qty: int(r.qty, 1, 1), unit: int(r.unit), side: r.side === 'sale' ? 'sale' : 'buy', tax: int(r.tax) });
  }
  return { page: int(m?.page), total: int(m?.total), rows };
}

/** YEAR state reasons (server/year/index.js) that mean another holder now speaks on this socket. */
export const HOLDER_REASONS = new Set(['signed_out', 'guest_reset', 'guest_replaced', 'account_deleted', 'account_merged']);

/**
 * Who speaks on this socket: YEAR's holder kind plus the account the link signed in as (its pid). A key only, kept
 * in memory: never rendered, never sent. null while YEAR is not online (no holder known).
 * The key alone does not tell two holders apart in every case, and nothing here relies on it doing so: two fresh
 * guests are both 'guest|', and on a hello.auth connect year_state comes before the link's auth frame, so an
 * account reads 'account|' until its pid fills in. A replaced holder on one socket is told by the server's YEAR reason
 * (HOLDER_REASONS: signed_out, guest_reset, guest_replaced, account_deleted, account_merged), a kind change, or the
 * link's sign-out / pid switch, and unanswered actions never outlive their socket, so keys are never compared
 * across sockets.
 */
export function holderKey(yearState, net) {
  return yearState && yearState.online ? `${yearState.holderKind || ''}|${net?.auth?.account?.pid || ''}` : null;
}

/**
 * @param {{ net: object, year?: { getState(): object, on(ev: string, cb: Function): Function } | null,
 *   randomBytes?: (n: number) => Uint8Array, now?: () => number }} opts
 */
export function createEconClient({
  net, year = null, randomBytes = defaultRandomBytes, now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout,
} = {}) {
  const handlers = new Map();
  let cfg = { on: null, book: false, market: 'off', wardrobe: null }; // on: null = not told yet
  let state = null;
  let lastRawState = null;
  let lastCatalogCredits120 = undefined;
  let lastRev = -Infinity;
  let helloSent = false;
  // The wait after an auth change (rules CI1, CI2; the table of every start and end is in the PR body). The link signed
  // in, out or switched (also during a reconnect or a cold start): nothing of ECON shows and nothing goes (no hello,
  // no read, no action) until YEAR re-binds the socket to a holder of the kind the link's auth names, or
  // REBIND_FALLBACK_MS pass, whichever is first. Every wait has its fallback timer; a socket that comes online during
  // a wait starts it again from there.
  let awaitRebind = false;
  let rebindTimer = null;
  // a sign-out made here (link.auth.logout, sent on the open socket) that the server has not answered yet: a YEAR
  // re-bind does not end its wait (it may be the re-bind of the account signing out, CI2-1); only the server's own
  // signed_out, the fallback, or a new socket do. It belongs to the socket it was sent on: every socket close clears
  // it, also one the link reports with no state change (its 'socket' event, CI2-2).
  let outPending = false;
  // This socket's own account, as the link's auth frames on it named it (CI1-same, CI2-1). All three start over with
  // each socket and go with it:
  // - confirmedPid: the pid the last auth frame on this socket signed in (null: none yet, or signed out since);
  // - yearBoundThisSocket: YEAR has named a holder on this socket (its first year_state after the socket came online);
  // - sessionHello: this socket's hello carried the link's stored session (the server binds that account at join).
  let confirmedPid = null;
  let yearBoundThisSocket = false;
  let sessionHello = false;
  const inflight = new Map(); // req -> { req, msg, key, at, seq, meta }: unanswered, this socket and holder only
  // CI3-2, the settle path. The socket's own order: every frame sent on it is numbered (seq); a hello the server takes
  // is answered with econ_cfg and then the state (server onHello), a hello it refuses gets nothing, and the frames of
  // one socket are answered in order. So each econ_cfg (except the socket's first, sent at connect) answers the oldest
  // hello still in helloQ; an econ_result for an action of seq s shows every frame before it was handled (a hello
  // before it that got no econ_cfg was refused). Matching a cfg to an older hello than the real one only delays a
  // release, never makes one early. (A market build also sends econ_cfg when the market mode changes; v1 has no market.)
  let sendSeq = 0; // frames sent on this socket
  let helloQ = []; // the seqs of hellos sent on this socket and not matched to an econ_cfg yet
  let cfgSeen = false; // this socket's first econ_cfg (its connect) came
  let helloDone = 0; // the seq of the newest hello the server has answered (its econ_cfg came): its econ_state follows
  let settleTimer = null;
  let lastSettle = -Infinity; // when the settle path last said hello
  // the 20 s between two task claims (v3 D1): the local time a claim may go again. From econ_state, as
  // caps.taskReadyAt - now (both server times) counted from the frame's arrival; from task_too_soon, its retryMs.
  let taskReadyLocal = 0;
  // the session chest (v3 D3): econ_state.lastSessionChest, the ledger id of the newest one. The first value after a
  // connect, a reconnect or a holder change is a baseline; a larger one later means a new chest, told once.
  let chestBase = null; // null: no baseline on this socket and holder yet
  // the lesson books (econ_state.lastLessonBooks.id, a ledger id): the same rule as the session chest. The first value
  // after a connect, a reconnect or a holder change is a baseline (a grant made while away shows only in the bar); a
  // different id later is a new grant, told once
  let lessonBase = null; // null: no baseline on this socket and holder yet

  function on(ev, cb) {
    if (!handlers.has(ev)) handlers.set(ev, new Set());
    handlers.get(ev).add(cb);
    return () => handlers.get(ev)?.delete(cb);
  }
  function emit(ev, detail) {
    for (const cb of [...(handlers.get(ev) || [])]) {
      try { cb(detail); } catch (e) { console.error('[econ] listener', ev, e); }
    }
  }

  const online = () => !!net && net.state === 'online' && typeof net.sendExt === 'function';
  /** Send one frame on the open socket; its seq on this socket, or 0 when it did not go. */
  function send(obj) {
    if (!online() || !net.sendExt(obj)) return 0;
    sendSeq++;
    if (obj.t === 'econ_hello') helloQ.push(sendSeq);
    return sendSeq;
  }
  const rawSend = (obj) => send(obj) > 0;
  /** A socket closed: its order, its hellos and its settle timer go with it (the next socket starts over). */
  function resetSocketOrder() {
    sendSeq = 0;
    helloQ = [];
    cfgSeen = false;
    helloDone = 0;
    lastSettle = -Infinity;
    if (settleTimer != null) { clearTimer(settleTimer); settleTimer = null; }
  }

  function yearReady() {
    if (!year || typeof year.getState !== 'function') return true; // no YEAR client to wait for
    const s = year.getState();
    return !!(s && s.online && s.serverAuthoritative);
  }

  /** Forget every unanswered action (socket closed, another holder): their answers, if any come, are ignored. */
  function dropAll() {
    if (settleTimer != null) { clearTimer(settleTimer); settleTimer = null; }
    if (!inflight.size) return;
    inflight.clear();
    emit('pending');
  }
  /** An action with this key is unanswered: it is not sent again (and its button stays disabled). Never by time. */
  function busy(k) {
    for (const e of inflight.values()) if (e.key === k) return true;
    return false;
  }
  /** Some action has been unanswered for BUSY_MS or more: the settle path runs (the UI may say it is waiting). */
  function waiting() {
    const t = now();
    for (const e of inflight.values()) if (t - e.at >= BUSY_MS) return true;
    return false;
  }

  // ---- CI3-2, the settle path: BUSY_MS after an action with no answer, econ_hello (again every BUSY_MS while one is
  // still unanswered: a refused hello never answers); the econ_state after the econ_cfg of a hello sent after the
  // action frees it
  function armSettle() {
    if (settleTimer != null) { clearTimer(settleTimer); settleTimer = null; }
    if (!inflight.size) return;
    let due = Infinity;
    for (const e of inflight.values()) due = Math.min(due, e.at + BUSY_MS);
    due = Math.max(due, lastSettle + BUSY_MS);
    settleTimer = setTimer(settleTick, Math.max(0, due - now()));
    settleTimer?.unref?.();
  }
  function settleTick() {
    settleTimer = null;
    if (!inflight.size) return;
    if (waiting() && cfg.on === true && helloSent && !awaitRebind && kindAgrees() && send({ t: 'econ_hello' })) {
      lastSettle = now();
      emit('pending'); // the UI may show the wait now
    }
    armSettle();
  }
  /** An econ_cfg came on this socket: the server answered the oldest hello still unmatched (never the connect's cfg). */
  function onCfgFrame() {
    // (also before the link's welcome: a frame of the socket now opening; the last one's order was reset at its close)
    if (!cfgSeen) { cfgSeen = true; return; }
    const h = helloQ.shift();
    if (h != null && h > helloDone) helloDone = h;
  }
  /** An econ_result for the action of this seq: every frame before it was handled; a hello before it with no cfg was refused. */
  function handledThrough(seq) {
    if (Number.isInteger(seq) && seq > 0) helloQ = helloQ.filter((h) => h > seq);
  }
  /** An econ_state applied after a hello's econ_cfg: every action sent before that hello is settled (it reflects them). */
  function settleBefore(seq) {
    let freed = 0;
    for (const [req, e] of inflight) if (e.seq < seq) { inflight.delete(req); freed++; }
    if (freed) { emit('pending'); armSettle(); }
  }

  /**
   * CI2-1: YEAR's holder kind is the one the link's auth names (signed in: an account; signed out: a guest). While they
   * disagree the socket is not yet (or no longer) the holder this page shows: no hello, no state applies, no action.
   * Without a YEAR client, or before YEAR names this socket's holder, there is no holder kind to compare (no hello
   * goes then anyway: maybeHello waits for YEAR; a state the server pushes first: held-attach.test).
   */
  function kindAgrees() {
    // A socket whose hello carried a session is the account the link names only once an auth frame on this socket
    // names it: after a reconnect the link may still name the account of the previous socket while the server bound the
    // session it holds now (another account). Until then nothing shows, nothing goes and no hello goes.
    if (online() && sessionHello && net?.auth?.account && confirmedPid === null) return false;
    if (!year || typeof year.getState !== 'function') return true;
    const ys = year.getState();
    if (!ys || !ys.online || !ys.serverAuthoritative || !ys.holderKind) return true;
    return ys.holderKind === (net?.auth?.account ? 'account' : 'guest');
  }

  function maybeHello() {
    if (helloSent || awaitRebind || cfg.on === false || !online() || !yearReady() || !kindAgrees()) return false;
    if (!rawSend({ t: 'econ_hello' })) return false;
    helloSent = true;
    waitState();
    pumpReads(); // the market's reads asked for before hello (an open window on 'online') go now
    return true;
  }

  // ---- the lock's wait (spec 10): a hello the server leaves unanswered (the holder owes work it cannot settle yet),
  // or a `retired` answer, is followed by another hello later on the same socket, until an econ_state comes
  let waitTimer = null;
  let waitTry = 0;
  function waitState() {
    if (waitTimer != null) return;
    const ms = HELLO_RETRY_MS[Math.min(waitTry, HELLO_RETRY_MS.length - 1)];
    waitTimer = setTimer(() => {
      waitTimer = null;
      if (!helloSent || cfg.on === false || !online()) { waitTry = 0; return; }
      waitTry++;
      rawSend({ t: 'econ_hello' });
      waitState();
    }, ms);
    waitTimer?.unref?.(); // never keeps a node process (the tests) alive
  }
  function stopWait() {
    if (waitTimer != null) { clearTimer(waitTimer); waitTimer = null; }
    waitTry = 0;
  }

  // rev is strictly increasing for the life of one socket (also across sign-in and merge, per the server): it starts over only
  // when a new socket opens
  function onSocketOpen() {
    confirmedPid = null;
    yearBoundThisSocket = false;
    sessionHello = !!net?.auth?.hasToken; // the link sends its stored session in the hello it opens the socket with
    lastRev = -Infinity;
    chestBase = null; // the next econ_state is a baseline (a reconnect never toasts an old chest)
    lessonBase = null; // and never old lesson books
    taskReadyLocal = 0;
    sentReads.length = 0; // answers of the old socket never come
    skipReads = 0;
    mkt.clear();
    if (awaitRebind) armFallback(); // CI2-2: a socket that comes online during a wait arms the fallback from now
    maybeHello();
  }
  function onSocketClosed() {
    forgetSocketAccount();
    resetSocketOrder();
    // the next socket's hello carries the link's auth as it is now: the server binds that holder (and the kind check
    // holds back any state until YEAR names a holder of that kind)
    endWait();
    // nothing outlives its socket: no state, no unanswered action, no read (the next socket's econ_state shows what
    // happened; an open window asks again on 'online'); whatever arrives next is a baseline
    resetIdentity('offline');
  }

  function forgetSocketAccount() {
    confirmedPid = null;
    yearBoundThisSocket = false;
    sessionHello = false;
  }

  /**
   * CI1-same: the link's signed_in names the account this socket already holds, so it needs no wait. True only when
   * the frame brings no new session (no token: the server sends one with every sign-in or switch that changes who is
   * on the socket), no wait is running (a running one is never ended by such a frame), YEAR holds an account on this
   * socket (its year_state on this socket said so), no auth frame on this socket named another account, and no
   * sign-out sent here is unanswered. Then the session is the one this socket's hello carried (a cold start, a
   * reconnect) or a refresh of the same account (terms, verification), and YEAR bound it at join.
   */
  function sameAccount(m, pid) {
    if (m.state !== 'signed_in' || pid === null || m.token !== undefined) return false;
    if (awaitRebind || outPending || !online() || !yearBoundThisSocket) return false;
    if (!year || typeof year.getState !== 'function') return false;
    const ys = year.getState();
    if (!ys || !ys.online || !ys.serverAuthoritative || ys.holderKind !== 'account') return false;
    return confirmedPid === null || confirmedPid === pid;
  }

  /** An auth change (CI1): clear ECON and wait; a new change during the wait restarts it. */
  function startWait(reason) {
    resetIdentity(reason);
    awaitRebind = true;
    armFallback();
  }
  function armFallback() {
    if (rebindTimer != null) clearTimer(rebindTimer);
    rebindTimer = setTimer(() => { rebindTimer = null; awaitRebind = false; outPending = false; maybeHello(); }, REBIND_FALLBACK_MS);
    rebindTimer?.unref?.();
  }
  function endWait() {
    if (rebindTimer != null) { clearTimer(rebindTimer); rebindTimer = null; }
    awaitRebind = false;
    outPending = false;
  }
  /** A socket closed (a state change away from online, or the link's 'socket' event with none): nothing outlives it. */
  function socketGone() {
    outPending = false;
    forgetSocketAccount();
    resetSocketOrder();
    // a socket that was online: its state change follows (onSocketClosed); one that never was: its wait ends with it,
    // and the next socket's hello carries the link's auth as it is now
    if (!online()) endWait();
  }

  /**
   * The one identity reset: a sign-in, sign-out or account switch at the link, YEAR
   * re-binding the socket, the socket closing, or ECON going off. Nothing of the previous holder stays: no state (ECON
   * shows no data until the new holder's econ_state comes, never the old one's), no unanswered action, no timer (the
   * lock's hello wait, the read pump), no read queued or cached, no hello said, no session-chest baseline. Then one
   * 'holder' event: every UI module closes its dialogs and confirms, cancels its timers and repaints from no state
   * (the identity table in the PR body lists each piece of cached UI state and where it is reset).
   */
  function resetIdentity(reason) {
    state = null;
    lastRawState = null;
    lastCatalogCredits120 = undefined;
    dropAll();
    stopWait();
    helloSent = false;
    chestBase = null;
    lessonBase = null;
    taskReadyLocal = 0;
    if (readTimer != null) { clearTimer(readTimer); readTimer = null; }
    readQ.clear();
    if (reason === 'offline') { sentReads.length = 0; skipReads = 0; } // answers of a closed socket never come
    else { skipReads += sentReads.length; sentReads.length = 0; } // the old holder's answers come first: skipped unseen
    mkt.clear();
    emit('holder', { reason });
  }

  // ---- market reads: throttled (one per READ_GAP_MS), newest request per kind wins, pages cached per query
  let lastReadAt = -Infinity;
  let readTimer = null;
  const readQ = new Map(); // 'query' | 'mine' | 'hist' -> { msg, tries } (not yet sent)
  let skipReads = 0; // answers still to come for a previous holder on this socket (dropped unseen)
  const sentReads = []; // [{ kind, key?, q?, page?, msg, at }] in send order; the server answers one socket in order
  const mkt = {
    pages: new Map(), // queryKey -> { data, at }
    mine: null, // { data, at }
    hist: new Map(), // page -> { data, at }
    clear() { this.pages.clear(); this.mine = null; this.hist.clear(); },
    /** keep what is drawn until the fresh answer comes, but never serve it as fresh again */
    stale() {
      for (const e of this.pages.values()) e.at = -Infinity;
      for (const e of this.hist.values()) e.at = -Infinity;
      if (this.mine) this.mine.at = -Infinity;
    },
  };
  const canRead = () => cfg.on === true && cfg.market !== 'off' && online() && helloSent;
  function pumpReads() {
    if (readTimer != null) { clearTimer(readTimer); readTimer = null; }
    if (!readQ.size || !canRead()) return;
    const wait = lastReadAt + READ_GAP_MS - now();
    if (wait > 0) { readTimer = setTimer(pumpReads, wait); return; }
    const [kind, { msg, tries }] = readQ.entries().next().value;
    readQ.delete(kind);
    if (rawSend(msg)) {
      lastReadAt = now();
      const e = { kind, msg, tries, at: lastReadAt };
      if (kind === 'query') { e.q = normQuery(msg); e.key = queryKey(e.q); }
      if (kind === 'hist') e.page = msg.page;
      sentReads.push(e);
    }
    if (readQ.size) readTimer = setTimer(pumpReads, READ_GAP_MS);
  }
  function read(kind, msg, tries = 0) {
    readQ.set(kind, { msg, tries });
    pumpReads();
  }
  const fresh = (e) => !!e && now() - e.at < PAGE_TTL_MS;

  /**
   * Listings for a query. Returns the cached page (or null) at once; asks the server when there is none or it is old
   * (force: always; peek: never, for drawing).
   */
  function mktQuery(q = {}, { force = false, peek = false } = {}) {
    const n = normQuery(q);
    const hit = mkt.pages.get(queryKey(n));
    if (peek || (!force && fresh(hit))) return hit ? hit.data : null;
    if (cfg.market !== 'off') read('query', { t: 'econ_mkt_query', ...n });
    return hit ? hit.data : null;
  }
  function mktMine({ force = false, peek = false } = {}) {
    if (peek || (!force && fresh(mkt.mine))) return mkt.mine ? mkt.mine.data : null;
    if (cfg.market !== 'off') read('mine', { t: 'econ_mkt_mine' });
    return mkt.mine ? mkt.mine.data : null;
  }
  function mktHistory(page = 0, { force = false, peek = false } = {}) {
    const p = int(page);
    const hit = mkt.hist.get(p);
    if (peek || (!force && fresh(hit))) return hit ? hit.data : null;
    if (cfg.market !== 'off') read('hist', { t: 'econ_mkt_history', page: p });
    return hit ? hit.data : null;
  }
  /** Something changed on the board (a trade, a cancel, a price that moved): every cached read is old now. */
  function mktInvalidate() { mkt.stale(); }

  /**
   * The answer to the oldest outstanding read that matches; reads ahead of it were refused or lost (dropped).
   * Returns the entry, or null (nothing matched: nothing is dropped then).
   */
  function takeRead(match) {
    const i = sentReads.findIndex(match);
    if (i < 0) return null;
    return sentReads.splice(0, i + 1)[i];
  }
  /** A refused read (econ_result without a req: rate, bad_args): the oldest outstanding read; 'rate' tries it once more. */
  function onReadRefused(m) {
    if (skipReads > 0) { skipReads--; return; }
    const e = sentReads.shift();
    if (!e) return;
    // tried once more after the gap, unless a newer read of the same kind is already waiting
    if (m.code === 'rate' && e.tries < 1 && !readQ.has(e.kind)) read(e.kind, e.msg, e.tries + 1);
  }

  function onMarketMessage(m) {
    if (skipReads > 0 && (m.t === 'econ_mkt_page' || m.t === 'econ_mkt_mine' || m.t === 'econ_mkt_hist')) { skipReads--; return; }
    switch (m.t) {
      case 'econ_mkt_page': {
        const data = normPage(m);
        // match the answer to the oldest query of this page number; older unanswered ones were dropped
        const t = now();
        let sq = null;
        // only an answer to a read still outstanding on this socket and holder is cached: after a sign-in the list is
        // cleared, so a late page made for the previous holder (its own rows, its block filter) is never kept
        if (m.cat != null || m.kind != null || m.dept != null || Array.isArray(m.kinds)) {
          // the server echoed the query (not required by the frozen protocol; used if it comes)
          const key = queryKey({ cat: m.cat, kind: m.kind, dept: m.dept, kinds: m.kinds, page: data.page });
          sq = takeRead((e) => e.kind === 'query' && e.key === key);
        } else {
          sq = takeRead((e) => e.kind === 'query' && e.q.page === data.page && t - e.at <= QUERY_WAIT_MS);
        }
        if (sq) mkt.pages.set(sq.key, { data, at: t });
        emit('mkt_page', { key: sq ? sq.key : null, query: sq ? { ...sq.q } : null, data });
        return;
      }
      case 'econ_mkt_mine': {
        // as for pages: only the answer to a read still outstanding for this holder is kept (and drawn)
        if (!takeRead((e) => e.kind === 'mine')) return;
        const data = normMine(m);
        mkt.mine = { data, at: now() };
        emit('mkt_mine', data);
        return;
      }
      case 'econ_mkt_hist': {
        const data = normHist(m);
        if (!takeRead((e) => e.kind === 'hist' && e.page === data.page)) return;
        mkt.hist.set(data.page, { data, at: now() });
        emit('mkt_hist', data);
        return;
      }
      case 'econ_mkt_sold': {
        const sale = normSale({ ...m, at: m.at ?? now() });
        if (!sale) return;
        mkt.stale();
        emit('mkt_sold', sale);
        return;
      }
    }
  }

  function onMessage(m) {
    if (!m || typeof m.t !== 'string' || !m.t.startsWith('econ_')) return;
    switch (m.t) {
      case 'econ_cfg': {
        onCfgFrame();
        cfg = { on: m.on === true, book: m.book === true, market: marketMode(m.market), wardrobe: wardrobeCfg(m.wardrobe, now()) };
        if (cfg.market === 'off') { readQ.clear(); mkt.clear(); }
        if (!cfg.on) resetIdentity('off');
        emit('cfg', { ...cfg });
        maybeHello();
        return;
      }
      case 'econ_state': {
        if (cfg.on === false || !online()) return; // a frame of a closed socket is never applied
        // the link signed in, out or switched and YEAR has not re-bound the socket yet: a state now is the previous
        // holder's (sent before the server handled the change), never shown; the new holder's comes after its hello
        if (awaitRebind) return;
        // CI2-1: YEAR's holder is not of the kind the link's auth names: not this page's holder, never shown
        if (!kindAgrees()) return;
        if (typeof m.rev !== 'number' || !Number.isFinite(m.rev)) return; // no rev, no order: dropped
        if (m.rev <= lastRev) return; // stale or repeated
        lastRev = m.rev;
        stopWait(); // the holder is served: no lock (or it has ended)
        if (helloDone > 0) settleBefore(helloDone); // CI3-2: this state answers that hello (or comes after its answer)
        lastRawState = m;
        lastCatalogCredits120 = yearCredits120Opt();
        state = normalizeState(m, lastCatalogCredits120 === undefined ? undefined : { credits120: lastCatalogCredits120 });
        taskReadyLocal = state.caps.taskReadyAt > 0 && state.now > 0 ? now() + Math.max(0, state.caps.taskReadyAt - state.now) : 0;
        const chest = state.lastSessionChest;
        let newChest = false;
        if (chestBase === null) chestBase = chest || 0;
        else if (chest != null && chest > chestBase) { chestBase = chest; newChest = true; }
        const lesson = state.lastLessonBooks;
        let newLesson = null;
        if (lessonBase === null) lessonBase = lesson ? lesson.id : 0;
        else if (lesson && lesson.id !== lessonBase) { lessonBase = lesson.id; newLesson = { ...lesson }; }
        // econ_cfg can arrive before this chunk listens; a state from the server means ECON is on there
        const wasUnknown = cfg.on === null;
        if (wasUnknown) cfg = { ...cfg, on: true };
        emit('state', state);
        if (wasUnknown) emit('cfg', { ...cfg });
        if (newChest) emit('session_chest', { id: chest });
        if (newLesson) emit('lesson_books', newLesson);
        return;
      }
      case 'econ_result': {
        if (awaitRebind || !kindAgrees()) return; // the previous holder's answer (its actions were dropped with the reset)
        if (typeof m.req !== 'string') { if (m.ok !== true && (sentReads.length || skipReads)) onReadRefused(m); return; }
        const entry = inflight.get(m.req);
        if (!entry) return; // not asked on this socket by this holder (dropped, forgotten, or never ours): ignored
        inflight.delete(m.req);
        handledThrough(entry.seq);
        armSettle();
        if (entry.msg.t.startsWith('econ_mkt_') && (m.ok === true || m.code === 'price_changed' || m.code === 'listing_gone')) mktInvalidate();
        if (entry.msg.t === 'econ_task' && m.code === 'task_too_soon' && Number.isFinite(num(m.retryMs))) {
          taskReadyLocal = now() + Math.max(0, Math.min(60_000, num(m.retryMs)));
        }
        // `retired` on this holder's own action: the lock (spec 10) or a re-bind YEAR has not applied yet; ask again
        // later, so the state comes back on this socket once the server can serve the holder
        if (m.code === 'retired') waitState();
        emit('pending');
        emit('result', { ...m, ok: m.ok === true, action: entry.msg, meta: entry.meta });
        return;
      }
      default:
        if (m.t.startsWith('econ_mkt_') && cfg.on !== false) onMarketMessage(m);
    }
  }

  /**
   * Send a mutating action. Returns its req, or null when it could not go (offline / ECON off / same action busy).
   * `key` names what the action is about (e.g. 'use:12'); while one is unanswered the same key is not sent again.
   */
  function act(t, fields, key, meta = null) {
    if (cfg.on !== true || !online() || !helloSent || awaitRebind || !kindAgrees()) return null;
    const k = key || t;
    if (busy(k)) return null;
    let req = makeReq(randomBytes);
    while (inflight.has(req) || !validReq(req)) req = makeReq(randomBytes);
    const msg = { t, req, ...fields };
    const seq = send(msg);
    if (!seq) return null;
    inflight.set(req, { req, msg, key: k, at: now(), seq, meta });
    if (settleTimer == null) armSettle();
    emit('pending');
    return req;
  }

  const offs = [];
  if (net?.on) {
    offs.push(net.on('message', onMessage));
    offs.push(net.on('state', (s) => {
      if (s !== 'online') {
        onSocketClosed();
        emit('offline');
      } else {
        onSocketOpen();
        emit('online');
      }
    }));
    // CI2-2: the link's own word that a socket closed, also when its state does not change (a socket that dies before
    // welcome while the link is already 'retrying' emits no state event)
    offs.push(net.on('socket', (ev) => { if (ev && ev.open === false) socketGone(); }));
  }
  // Another holder on this socket (the client's rule): a YEAR reason in HOLDER_REASONS or a holder-kind change while online
  // resets; keys are never compared (two fresh guests both read 'guest|'). Every unanswered action is dropped
  // (decided: a guest's pending action is dropped on its sign-in too; the player redoes it), and so are the market's
  // reads and cached pages: pages carry who asked (own rows, the block filter), My listings and History are the
  // holder's own. The link's auth change comes first (CI1, below): it resets and starts the wait; YEAR's re-bind ends
  // the wait and says the hello. A re-bind YEAR makes alone (a merge, a guest reset) resets too.
  function yearCredits120Opt() {
    const hasYearC120 = year && (typeof year.credits120Active === 'boolean' || typeof year.getState?.()?.credits120 === 'boolean');
    return hasYearC120 ? (year.credits120Active === true || year.getState?.()?.credits120 === true) : undefined;
  }
  function refreshCatalogNormalization() {
    if (!lastRawState || !state) return;
    const c120Now = yearCredits120Opt();
    if (c120Now === lastCatalogCredits120) return;
    lastCatalogCredits120 = c120Now;
    state = normalizeState(lastRawState, c120Now === undefined ? undefined : { credits120: c120Now });
    emit('state', state);
  }

  if (year?.on) {
    offs.push(year.on('cfg', () => { refreshCatalogNormalization(); }));
    offs.push(year.on('change', ({ state: ys, prev, reason } = {}) => {
      if (online() && ys?.online && ys.serverAuthoritative && ys.holderKind) yearBoundThisSocket = true;
      // any other change (a class, a level, a declaration) is the same holder
      const rebound = HOLDER_REASONS.has(reason)
        || !!(ys?.online && prev?.online && ys.holderKind && prev.holderKind && ys.holderKind !== prev.holderKind);
      if (rebound) {
        // YEAR has re-bound this socket (its year_state comes with the re-bind): econ_hello for the new holder. The
        // server runs a holder's catch-ups on its hello (spec 6.1, 9, 10.1: merges, course rewards, the starter, the
        // study tasks); until YEAR re-binds, ECON refuses the socket's frames with `retired`.
        // Every re-bind resets, also after the link's own reset: a state of the previous holder may have been applied
        // before that reset could hold it back (or after it, on an older client), and nothing of it may stay on the new one.
        resetIdentity('rebind');
        // CI2-1: the re-bind ends the wait only for a holder of the kind the link's auth names, and never while a
        // sign-out sent here is unanswered; otherwise it resets and the wait goes on (with its fallback)
        if (!outPending && kindAgrees()) endWait();
        else { awaitRebind = true; if (rebindTimer == null) armFallback(); }
      }
      // a YEAR state that is not a re-bind (also the first one on a new socket) never ends the wait: after an auth
      // change during a reconnect, the first year_state may still be the previous holder's
      maybeHello(); // year_state arrived (first time on this socket, or for a new holder): the server knows the holder
      refreshCatalogNormalization();
    }));
  }
  if (net?.on) {
    // CI1: every sign-in and sign-out the link reports (a switch is a sign-in) resets ECON and starts the wait, except
    // a signed_in that names the account this socket already holds (CI1-same): it resets the same way and says the
    // hello at once, so a signed-in page shows its state one round trip after the auth frame, not after the fallback
    offs.push(net.on('auth', (m) => {
      if (m?.state !== 'signed_in' && m?.state !== 'signed_out') return; // code_sent, error: no change
      const pid = typeof m.account?.pid === 'string' && m.account.pid ? m.account.pid : null;
      if (sameAccount(m, pid)) {
        confirmedPid = pid;
        resetIdentity(m.state);
        maybeHello();
        return;
      }
      startWait(m.state);
      // a signed_in with no pid confirms no account, but is an auth frame on this socket all the same
      confirmedPid = m.state === 'signed_in' ? (pid ?? '') : null;
      if (m.state === 'signed_out') yearBoundThisSocket = false; // the next YEAR state names the guest
      // the link's own sign-out, sent on the open socket: until the server answers, YEAR's re-binds do not end the wait
      // (an unsent one goes with no socket: the next socket's hello carries no session). Any server frame answers it.
      outPending = m.state === 'signed_out' && m.local === true && m.sent === true;
    }));
  }

  return {
    on,
    get cfg() { return { ...cfg }; },
    get active() { return cfg.on === true; },
    get state() { return state; },
    get lastRev() { return lastRev; },
    get helloSent() { return helloSent; },
    /** The socket is up (whether or not this holder's state has come yet). */
    get connected() { return online(); },
    get canAct() { return cfg.on === true && online() && helloSent && !awaitRebind && kindAgrees(); },
    get pending() { return [...inflight.values()].map((e) => ({ ...e, msg: { ...e.msg } })); },
    /** An action with this key (e.g. 'task:12') is unanswered: the UI keeps its button disabled (CI3-2: never by time). */
    isBusy: (key) => busy(key),
    /** An action has been unanswered for BUSY_MS or more: the settle path is running (the UI may say it is waiting). */
    get waiting() { return waiting(); },
    hello: maybeHello,
    _onMessage: onMessage,
    enrol: (courseId) => act('econ_enrol', { courseId }, 'enrol:' + courseId),
    unenrol: (courseId) => act('econ_unenrol', { courseId }, 'enrol:' + courseId),
    task: (taskId) => act('econ_task', { taskId }, 'task:' + taskId),
    /** ms until a task claim may go (the 20 s gap; 0 = now). */
    taskWaitMs: () => Math.max(0, taskReadyLocal - now()),
    use: (id, meta) => act('econ_use', { itemId: id }, 'use:' + id, meta),
    /** Read one Skill Book (by its item id) for a course; the same busy key as using that item. */
    read: (id, courseId, meta) => act('econ_read', courseId ? { itemId: id, courseId } : { itemId: id }, 'use:' + id, meta),
    /** The first-time guide was ended here (Done or Skip). */
    guideDone: () => act('econ_guide_done', {}, 'guide'),
    unwear: (wearSlot) => act('econ_unwear', { wearSlot }, 'wear:' + wearSlot),
    move: (id, slot, qty) => act('econ_move', qty == null ? { itemId: id, slot } : { itemId: id, slot, qty }, 'move:' + id),
    sort: () => act('econ_sort', {}, 'sort'),
    destroy: (id, qty) => act('econ_destroy', { itemId: id, qty }, 'destroy:' + id),
    counterSell: (kind, qty) => act('econ_counter_sell', { kind, qty }, 'counter:' + kind),
    storeBuy: (kind) => act('econ_store_buy', { kind }, 'store:' + kind),
    /** WARDROBE: buy one seasonal piece at the season's stall (docs/designs/wardrobe-christmas.md section 5). */
    wdBuy: (kind) => act('econ_wd_buy', { kind }, 'wd:' + kind),
    pageBuy: (meta) => act('econ_page_buy', {}, 'page', meta || null),
    claimPending: (id) => act('econ_claim_pending', { itemId: id }, 'claim:' + id),
    // market (spec 7, messages in spec 9): actions carry a req like every other action
    mktList: (id, qty, unit, meta) => act('econ_mkt_list', { itemId: id, qty, unit }, 'mkt:list:' + id, meta),
    mktBuy: (listingId, qty, expectUnit, meta) => act('econ_mkt_buy', { listingId, qty, expectUnit }, 'mkt:buy:' + listingId, meta),
    mktCancel: (listingId, meta) => act('econ_mkt_cancel', { listingId }, 'mkt:cancel:' + listingId, meta),
    mktQuery,
    mktMine,
    mktHistory,
    mktInvalidate,
    get canRead() { return canRead(); },
    dispose() {
      if (readTimer != null) { clearTimer(readTimer); readTimer = null; }
      stopWait();
      endWait();
      resetSocketOrder();
      readQ.clear();
      for (const off of offs) { try { off?.(); } catch {} }
      offs.length = 0;
      handlers.clear();
      inflight.clear();
    },
  };
}
