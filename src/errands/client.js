// Errand client controller: errand_cfg / errand_state / errand_result / errand_event over the game's link, plus the
// errand_hello / _accept / _handin / _abandon requests (docs/designs/professor-errands.md section 4).
// Pure JS (no DOM, no THREE), so node --test drives it with a fake net.
//
// Rules this file keeps:
// - errand_hello goes out as soon as the socket is online, and again on every reconnect and every auth change, so
//   the server can push this holder's errand_state. Never once the server has said the extension is disabled.
// - The link's 'err' event with `m: 'errand_*'` and code 'disabled' (link.js turns the frame into that event, it never
//   arrives as a 'message'), or `errand_cfg { on: false }`, marks the extension disabled for the rest of the page: no
//   errand_* frame is sent again (zero retries, zero violations), and every marker reads as 'done' (the calm blue
//   faculty badge). Any other errand_* err code toasts its friendly text.
// - errand_state replaces the whole state. errand_result answers the req it names; an answer for an unknown req is
//   ignored. errand_event kind 'arrived' toasts the arrival. An `err` frame for an errand_* request toasts its code.
// - accept / handin / abandon return a promise of their errand_result. A result unanswered for RESULT_WAIT_MS settles
//   as { ok: false, code: 'timeout' }, and a socket close or auth change settles every unanswered one as
//   { ok: false, code: 'offline' }, so no promise hangs. Nothing is ever resent.
import {
  ERRAND_MSG, ERRAND_MAX_ACTIVE, ERRAND_DAY_RE, ERRAND_SLOTS_PER_PROF, errandById, isProfessorId, profSpotById,
} from '../../shared/prof-errands.js';
import { itemById, MONEY_SHORT } from '../../shared/econ.js';

const REQ_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-'; // 64: one byte & 63 per char
export const REQ_LEN = 16;
export const RESULT_WAIT_MS = 10_000; // an action unanswered this long settles as { ok: false, code: 'timeout' }

const ACTIVE_KINDS = new Set(['deliver_prof', 'deliver_place', 'check', 'bring']);
const WHO = new Set(['student', 'visitor', 'closed']);

const ERRAND_ERROR_TEXT = Object.freeze({
  bag_full: 'Your Bag is full — make room before taking a parcel.',
  need_finds: 'You do not have the finds for this errand yet.',
  not_arrived: 'Not there yet — reach the destination on foot first.',
  too_far: 'Come a little closer — the professor needs to see you.',
  visitor: 'Sign in as a student to take campus errands.',
  stale: 'That errand is no longer on today\'s board.',
  max_active: `You already have ${ERRAND_MAX_ACTIVE} active errands — finish or abandon one first.`,
  not_active: 'That errand is not active any more.',
  hunt_off: 'The campus hunt is off right now, so this errand cannot be done.',
  must_walk: 'Stand on foot near the professor — land your broom first.',
  already_done: 'You already finished that errand today.',
  prof_busy: 'Finish or abandon this professor\'s active errand first.',
  wrong_prof: 'Bring this errand to the right professor.',
  missing_item: 'The quest parcel is not in your Bag.',
  retired: 'That errand is no longer offered — you can abandon it.',
  rate: 'Slow down a moment and try again.',
  try_later: 'Not right now — try again in a moment.',
  disabled: 'Campus errands are offline right now.',
  timeout: 'The campus server did not answer — try again in a moment.',
  offline: 'Not connected to the campus server right now.',
});
export const errandErrorText = (code) => ERRAND_ERROR_TEXT[code] || 'Something went wrong — try again in a moment.';

function defaultRandomBytes(n) {
  const a = new Uint8Array(n);
  globalThis.crypto.getRandomValues(a);
  return a;
}

/** A fresh request id: 16 characters of [A-Za-z0-9_-] (ERRAND_REQ_RE takes 8..28). */
export function makeReq(randomBytes = defaultRandomBytes) {
  const b = randomBytes(REQ_LEN);
  let s = '';
  for (let i = 0; i < REQ_LEN; i++) s += REQ_CHARS[b[i] & 63];
  return s;
}

const num = (v) => (v !== null && (typeof v === 'object' || typeof v === 'function' || typeof v === 'symbol') ? NaN : Number(v));
const int = (v, min = 0, fallback = 0) => { const n = num(v); return Number.isFinite(n) ? Math.max(min, Math.floor(n)) : fallback; };
const str = (v, max = 140) => (typeof v === 'string' ? v.slice(0, max) : '');
const bool = (v) => v === true || v === 1;

/** One errand_state offer, normalized against the shared catalogue (the frame's id must be a known errand). */
function normOffer(o) {
  // the server sends offers as { errandId, slot, ... } (server/errands/index.js offerOut); tests use { id, slot }
  const base = errandById(o?.errandId || o?.id);
  if (!base) return null;
  const slot = Number.isInteger(o?.slot) ? o.slot : null;
  if (slot === null || slot < 0 || slot >= ERRAND_SLOTS_PER_PROF) return null;
  return { ...base, slot };
}

/** One errand_state active row: known fields kept, everything else dropped. */
function normActive(a) {
  if (!a || typeof a.errandId !== 'string' || !a.errandId || !isProfessorId(a.giverId)) return null;
  const base = errandById(a.errandId);
  // a retired row (the errand left the catalogue in a later release: kind/title null) keeps kind 'retired', so the
  // player can still see and abandon it instead of it vanishing from the state
  const kind = ACTIVE_KINDS.has(a.kind) ? a.kind : (base ? base.kind : 'retired');
  return {
    errandId: a.errandId.slice(0, 48),
    giverId: a.giverId,
    profId: isProfessorId(a.profId) ? a.profId : a.giverId,
    day: str(a.day, 12),
    slot: Number.isInteger(a.slot) ? a.slot : (base ? base.slot ?? 0 : 0),
    kind,
    title: str(a.title, 120) || base?.title || (kind === 'retired' ? 'Retired errand' : 'Campus errand'),
    destLabel: str(a.destLabel, 120) || base?.destLabel || '',
    destPlace: str(a.destPlace, 120) || base?.destPlace || '',
    destX: Number.isFinite(num(a.destX)) ? num(a.destX) : (base?.destX ?? null),
    destZ: Number.isFinite(num(a.destZ)) ? num(a.destZ) : (base?.destZ ?? null),
    targetProfId: isProfessorId(a.targetProfId) ? a.targetProfId : (base?.targetProfId ?? null),
    itemKind: typeof a.itemKind === 'string' ? a.itemKind.slice(0, 64) : (base?.itemKind ?? null),
    findKind: typeof a.findKind === 'string' ? a.findKind.slice(0, 24) : (base?.findKind ?? null),
    findNeed: int(a.findNeed, 0, base?.findNeed ?? 0),
    findHave: int(a.findHave, 0, 0),
    arrived: bool(a.arrived),
    ready: kind === 'retired' ? false : bool(a.ready),
    xp: int(a.xp, 0, base?.xp ?? 0),
    distanceM: int(a.distanceM, 0, base?.distanceM ?? 0),
  };
}

/** errand_state → the clean state the UI trusts (unknown fields dropped). */
export function normalizeErrandState(m) {
  const offers = {};
  const rawOffers = m?.offers && typeof m.offers === 'object' && !Array.isArray(m.offers) ? m.offers : {};
  for (const profId of Object.keys(rawOffers)) {
    if (!isProfessorId(profId) || !Array.isArray(rawOffers[profId])) continue;
    const list = rawOffers[profId].map(normOffer).filter(Boolean);
    if (list.length) offers[profId] = list;
  }
  const active = (Array.isArray(m?.active) ? m.active : []).map(normActive).filter(Boolean);
  const doneToday = (Array.isArray(m?.doneToday) ? m.doneToday : []).flatMap((d) => {
    if (!d || !isProfessorId(d.profId)) return [];
    return [{ profId: d.profId, slot: Number.isInteger(d.slot) ? d.slot : -1, errandId: str(d.errandId, 48) || null }];
  });
  return {
    who: WHO.has(m?.who) ? m.who : 'closed',
    day: typeof m?.day === 'string' && ERRAND_DAY_RE.test(m.day) ? m.day : '',
    paidToday: int(m?.paidToday, 0, 0),
    paidCap: Math.max(0, int(m?.paidCap, 0, 3)),
    offers,
    active,
    doneToday,
  };
}

/**
 * createErrandClient({ net, toast, randomBytes, now, setTimer, clearTimer })
 * net: the game's link ({ state, sendExt(obj), on(ev, fn), auth }). toast(text): the game's one shared toast.
 * -> { state, markerStateFor, readyHandinsFor, activeFrom, availableOffersFor, accept, handin, abandon, onChange,
 *      hello, dispose }.
 * Events: 'change' (the state object, after every change).
 */
export function createErrandClient({
  net, toast = () => {}, randomBytes = defaultRandomBytes, now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout,
} = {}) {
  const handlers = new Set();
  let disabled = false;      // the server said the extension is off: no errand_* frame ever again on this page
  let server = null;         // the last normalized errand_state (null before the first)
  let pendingReq = null;     // the req of the newest unanswered action, or null
  const inflight = new Map(); // req -> { resolve, timer }

  const onlineNow = () => !disabled && !!net && net.state === 'online' && typeof net.sendExt === 'function';

  function emit() {
    const state = {
      online: onlineNow(),
      disabled,
      who: server?.who || 'closed',
      day: server?.day || '',
      paidToday: server?.paidToday ?? 0,
      paidCap: server?.paidCap ?? 3,
      offers: server?.offers || {},
      active: server?.active || [],
      doneToday: server?.doneToday || [],
      pendingReq,
    };
    for (const fn of [...handlers]) {
      try { fn(state); } catch (e) { console.error('[errands] listener', e); }
    }
  }
  const onChange = (fn) => { if (typeof fn === 'function') handlers.add(fn); return () => handlers.delete(fn); };

  /** Send one errand_* frame. False when disabled or offline: nothing goes out then, ever again once disabled. */
  function send(obj) {
    if (disabled || !onlineNow()) return false;
    try { return !!net.sendExt(obj); } catch { return false; }
  }
  const hello = () => send({ t: ERRAND_MSG.hello });

  function markDisabled() {
    if (disabled) return;
    disabled = true;
    clearHelloTimer();
    settleAll({ ok: false, code: 'disabled' });
    emit();
  }

  function settleAll(res) {
    if (!inflight.size) return;
    for (const [, e] of inflight) { if (e.timer != null) clearTimer(e.timer); e.resolve(res); }
    inflight.clear();
    pendingReq = null;
  }

  /** Track one request: the promise resolves with its errand_result, or a timeout/offline settle. */
  function track(req) {
    if (!req) return Promise.resolve({ ok: false, code: onlineNow() ? 'try_later' : 'offline' });
    return new Promise((resolve) => {
      const timer = setTimer(() => {
        if (inflight.delete(req)) { pendingReq = null; emit(); }
        resolve({ ok: false, code: 'timeout' });
      }, RESULT_WAIT_MS);
      timer?.unref?.();
      inflight.set(req, { resolve, timer });
      pendingReq = req;
      emit();
    });
  }

  function act(t, fields) {
    if (disabled || !onlineNow()) return null;
    let req = makeReq(randomBytes);
    while (inflight.has(req)) req = makeReq(randomBytes);
    if (!send({ t, req, ...fields })) return null;
    return req;
  }

  // ---- server frames ----------------------------------------------------------------------------------------------
  function onMessage(m) {
    if (!m || typeof m.t !== 'string') return;
    if (m.t === 'err') {
      // the hub answers an errand_* frame it does not handle (extension off server-side) with { t: 'err', code, m }
      if (typeof m.m === 'string' && m.m.startsWith('errand_')) {
        if (m.code === 'disabled') markDisabled();
        else toast(errandErrorText(m.code));
      }
      return;
    }
    if (!m.t.startsWith('errand_')) return;
    switch (m.t) {
      case ERRAND_MSG.cfg: {
        if (m.on === false) { markDisabled(); return; }
        // on: the extension is served; the state follows the hello
        return;
      }
      case ERRAND_MSG.state: {
        if (disabled || !onlineNow()) return;
        server = normalizeErrandState(m);
        emit();
        return;
      }
      case ERRAND_MSG.result: {
        const e = typeof m.req === 'string' ? inflight.get(m.req) : null;
        if (e) {
          inflight.delete(m.req);
          if (e.timer != null) clearTimer(e.timer);
          if (pendingReq === m.req) { pendingReq = null; }
          const res = { ...m, ok: m.ok === true };
          if (res.ok) resultToast(res);
          else toast(errandErrorText(res.code));
          e.resolve(res);
          emit();
        }
        return;
      }
      case ERRAND_MSG.event: {
        if (m.kind === 'arrived') {
          const giver = profSpotById(m.giverId);
          const place = str(m.place, 120) || 'the destination';
          toast(`Reached ${place} — return to ${giver ? giver.name : 'the professor'} to hand in!`);
        }
        return;
      }
      default:
        return;
    }
  }

  /** A successful result toast. Only a hand-in is an "Errand complete!": accept adds the parcel to the Bag, abandon is silent. */
  function resultToast(res) {
    if (res.act !== 'handin') {
      if (res.act === 'accept' && res.itemKind) toast('Errand accepted — parcel added to your Bag.');
      return;
    }
    const parts = [];
    if (Number.isInteger(res.xp) && res.xp > 0) parts.push(`+${res.xp} XP`);
    if (Number.isInteger(res.silver) && res.silver > 0) parts.push(`+${res.silver} ${MONEY_SHORT}`);
    if (typeof res.bookKind === 'string' && res.bookKind) {
      const name = itemById(res.bookKind)?.name || 'Skill Book';
      parts.push(`${name}${res.bookPending === true ? ' (Pending)' : ''}`);
    }
    toast(parts.length ? `Errand complete: ${parts.join(', ')}!` : 'Errand complete!');
  }

  function onSocketOpen() {
    if (!disabled) hello();
    emit();
  }
  function onSocketClosed() {
    clearHelloTimer();
    settleAll({ ok: false, code: 'offline' });
    emit();
  }

  // ---- hunt changes: gathering finds can complete a bring errand's finds, so ask for a fresh state (throttled) ----
  // The server pushes errand_state only on hello/mutations/arrival/auth/midnight, but a 'got'/'bag'/'hunt' event can
  // make an active bring errand ready; one debounced errand_hello (500 ms) gets the authoritative state pushed.
  let helloTimer = null;
  function clearHelloTimer() {
    if (helloTimer != null) { clearTimer(helloTimer); helloTimer = null; }
  }
  function onHuntChange() {
    if (helloTimer != null || !onlineNow()) return;
    if (!server?.active?.some((a) => a.kind === 'bring')) return;
    helloTimer = setTimer(() => {
      helloTimer = null;
      if (onlineNow() && server?.active?.some((a) => a.kind === 'bring')) hello();
    }, 500);
    helloTimer?.unref?.();
  }

  const offs = [];
  if (net?.on) {
    offs.push(net.on('message', onMessage));
    offs.push(net.on('state', (s) => { if (s === 'online') onSocketOpen(); else onSocketClosed(); }));
    // a sign-in, sign-out or account switch on a live socket: say hello again for the holder that now speaks
    offs.push(net.on('auth', () => { settleAll({ ok: false, code: 'offline' }); if (onlineNow()) hello(); emit(); }));
    offs.push(net.on('socket', (ev) => { if (ev && ev.open === false) onSocketClosed(); }));
    // the link turns a { t: 'err', code, m } frame into an 'err' EVENT (never a 'message'): an errand_* m with code
    // 'disabled' switches the extension off for good; any other errand_* code toasts its friendly text
    offs.push(net.on('err', (e) => {
      if (!e || typeof e.m !== 'string' || !e.m.startsWith('errand_')) return;
      if (e.code === 'disabled') markDisabled();
      else toast(errandErrorText(e.code));
    }));
    // hunt events: a gathered find may have finished a bring errand's finds
    offs.push(net.on('got', onHuntChange));
    offs.push(net.on('bag', onHuntChange));
    offs.push(net.on('hunt', onHuntChange));
  }
  if (onlineNow()) onSocketOpen();

  // ---- derived helpers --------------------------------------------------------------------------------------------
  const snapshot = () => ({
    online: onlineNow(),
    disabled,
    who: server?.who || 'closed',
    day: server?.day || '',
    paidToday: server?.paidToday ?? 0,
    paidCap: server?.paidCap ?? 3,
    offers: server?.offers || {},
    active: server?.active || [],
    doneToday: server?.doneToday || [],
    pendingReq,
  });

  /**
   * The marker state of one professor: 'ready' (bright gold ?) > 'available' (gold !) > 'progress' (silver ?) >
   * 'done' (calm blue badge: all done today, 3 active elsewhere, visitor, or the server offline/disabled).
   */
  function markerStateFor(profId) {
    if (!isProfessorId(profId)) return 'done';
    const s = snapshot();
    if (!s.online || s.disabled || s.who === 'closed') return 'done';
    for (const a of s.active) {
      if (a.ready !== true) continue;
      if (a.kind === 'deliver_prof' ? a.targetProfId === profId : a.giverId === profId) return 'ready';
    }
    if (s.who === 'student'
      && !s.active.some((a) => a.giverId === profId)
      && s.active.length < ERRAND_MAX_ACTIVE
      && availableOffersFor(profId).length > 0) return 'available';
    if (s.active.some((a) => a.giverId === profId && a.ready !== true)) return 'progress';
    return 'done';
  }

  /** Every active errand ready to hand in to profId (incoming deliver_prof parcels plus this professor's own). */
  function readyHandinsFor(profId) {
    return snapshot().active.filter((a) => a.ready === true && (a.kind === 'deliver_prof' ? a.targetProfId === profId : a.giverId === profId));
  }

  /** The active errand given by profId, or null. */
  function activeFrom(profId) {
    return snapshot().active.find((a) => a.giverId === profId) || null;
  }

  /** Today's offers of profId that are not in doneToday yet. */
  function availableOffersFor(profId) {
    const s = snapshot();
    const list = Array.isArray(s.offers[profId]) ? s.offers[profId] : [];
    return list.filter((o) => !s.doneToday.some((d) => d.profId === profId && (d.slot === o.slot || (d.errandId && d.errandId === o.id))));
  }

  /** Accept one offer: { t: 'errand_accept', req, profId, slot, day, errandId } -> Promise of its errand_result. */
  function accept(profId, offer) {
    if (!isProfessorId(profId) || !offer || !offer.id) return Promise.resolve({ ok: false, code: 'stale' });
    const req = act(ERRAND_MSG.accept, { profId, slot: int(offer.slot, 0, 0), day: snapshot().day, errandId: offer.id });
    return track(req);
  }

  /** Hand in one active errand to profId -> Promise of its errand_result. */
  function handin(profId, active) {
    if (!isProfessorId(profId) || !active || !active.errandId) return Promise.resolve({ ok: false, code: 'not_active' });
    const req = act(ERRAND_MSG.handin, { profId, giverId: active.giverId, errandId: active.errandId });
    return track(req);
  }

  /** Abandon the active errand of profId -> Promise of its errand_result. */
  function abandon(profId) {
    if (!isProfessorId(profId)) return Promise.resolve({ ok: false, code: 'stale' });
    const req = act(ERRAND_MSG.abandon, { profId });
    return track(req);
  }

  return {
    onChange,
    get state() { return snapshot(); },
    get disabled() { return disabled; },
    markerStateFor,
    readyHandinsFor,
    activeFrom,
    availableOffersFor,
    accept,
    handin,
    abandon,
    hello,
    _onMessage: onMessage,
    dispose() {
      clearHelloTimer();
      settleAll({ ok: false, code: 'offline' });
      for (const off of offs) { try { off?.(); } catch { /* already off */ } }
      offs.length = 0;
      handlers.clear();
    },
  };
}
