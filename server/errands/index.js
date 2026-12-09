// Professor errands across campus (docs/designs/professor-errands.md, section 4), behind PROF_ERRANDS=1. The five
// professors stand at their department buildings and offer three daily errands each; the server is the authority for
// every offer, accept, arrival, hand-in and reward. Every Wolf Buck, quest parcel and Skill Book it moves is one row of
// the economy's ledger (kinds errand_item and errand_reward), written through the economy's own errandAction in the
// same transaction as the errand rows (errand_active / errand_done in year.sqlite) and the YEAR XP deed.
//
//   Client -> server:  errand_hello   {}                                   ask for the config and the state
//                      errand_accept  {req, profId, slot, day, errandId}   take one of today's offers
//                      errand_handin  {req, profId, giverId, errandId}     hand an active errand in to profId
//                      errand_abandon {req, profId}                        drop the active errand of a giver
//   Server -> client:  errand_cfg {on, v, now, day}   errand_state {...}   errand_result {req, ok, ...}
//                      errand_event {kind: 'arrived', giverId, errandId, place}
//
// Logs carry holder ids, professor ids, errand ids and numbers only.
import crypto from 'node:crypto';
import { bool } from '../core/config.js';
import { Bucket } from '../core/ratelimit.js';
import {
  ERRAND_BOOK_CHANCE_BPS, ERRAND_DWELL_MS, ERRAND_MAX_ACTIVE, ERRAND_MAX_FRAME, ERRAND_MSG, ERRAND_PAID_WB_PER_DAY,
  ERRAND_PLACE_PAD_M, ERRAND_PROTOCOL_V, ERRAND_TALK_REACH_M, ERRAND_WB_PER_ERRAND, PROF_CAMPUS_SPOTS, PROF_IDS,
  dailyErrandsFor, errandById, errandDayKey, profSpotById, validErrandFrame,
} from '../../shared/prof-errands.js';
import { ErrandSchemaError, openErrandStore } from './store.js';

export const ARRIVAL_SCAN_MS = 250;      // arrivals are looked at this often (the dwell is ERRAND_DWELL_MS)
export const SWEEP_MS = 10 * 60 * 1000;  // retention sweep
/** The place YEAR's footCheck is asked about at a professor: only its on-foot answer is used (distance is ours). */
const FOOT_R = 24;

const T_RE = /"t"\s*:\s*"errand_/;
const ACTIONS = new Set([ERRAND_MSG.accept, ERRAND_MSG.handin, ERRAND_MSG.abandon]);
const fail = (code, extra) => (extra ? { ok: false, code, ...extra } : { ok: false, code });
const reqOf = (msg) => (typeof msg?.req === 'string' && msg.req.length <= 32 ? msg.req : null);
// What an errand_result carries from an action's result (nothing else of a stored result goes on the wire).
const RESULT_KEYS = ['code', 'act', 'errandId', 'giverId', 'itemKind', 'xp', 'silver', 'bookKind', 'bookPending'];

export function isProfErrandsEnabled(env = process.env) {
  return bool(env?.PROF_ERRANDS, false);
}

export function attachErrands(hub, env = process.env, opts = {}) {
  if (!opts.force && !isProfErrandsEnabled(env)) return null;
  if (!hub?.year?.store?.db || typeof hub.year.footCheck !== 'function') return null; // needs YEAR attached
  if (!opts.force && !bool(env?.ECON_ENABLED, false)) return null; // needs ECON (it may be held at a frame: closed)

  const now = typeof opts.now === 'function' ? opts.now : () => Date.now();
  const rollBook = typeof opts.rollBook === 'function' ? opts.rollBook : () => crypto.randomInt(10000) < ERRAND_BOOK_CHANCE_BPS;
  const bookRng = typeof opts.bookRng === 'function' ? opts.bookRng : undefined;
  const studentGateEnv = bool(env?.STUDENT_GATE, false);
  const log = (ev, data) => { try { hub.log?.(ev, data); } catch { /* a log line never fails an action */ } };

  let store;
  try {
    store = openErrandStore({ yearStore: hub.year.store, now });
  } catch (err) {
    if (err instanceof ErrandSchemaError) log('errand_off', { why: 'schema', err: err.message });
    else log('errand_err', { where: 'store', err: String(err?.message || err) });
    return null;
  }
  try {
    const s = store.settleMergedGuests();
    if (s.guests) log('errand_settle', s);
  } catch (err) { log('errand_err', { where: 'settle', err: String(err?.message || err) }); }

  const conns = new Map(); // conn.id -> entry
  const dwell = new Map(); // `${holderId}|${profId}` -> first ms seen inside the destination
  const stats = { frames: 0, accepts: 0, handins: 0, abandons: 0, arrivals: 0, refused: 0, rate: 0, swept: 0, returned: 0 };
  let closed = false;
  let lastDay = errandDayKey(now());
  let lastScanAt = -Infinity;
  let lastSweepAt = now();
  let hookedEcon = null;

  // ---- the economy, the hunt ----
  const econ = () => {
    const e = hub.econ;
    return e && typeof e.errandAction === 'function' && typeof e.holderFor === 'function' && e.store ? e : null;
  };
  const hunt = () => {
    const h = hub.hunt;
    return h && typeof h.itemCount === 'function' && typeof h.takeItems === 'function' && typeof h.returnItems === 'function' ? h : null;
  };
  const huntOn = () => !!hunt();

  const hooks = {
    isActiveQuestItem: (holderId, kind) => !closed && store.hasActiveItem(holderId, kind),
    onMergeInTx: (guestId, accountId) => { if (!closed) store.mergeInTx(guestId, accountId); },
    onForgetInTx: (holderId) => { if (!closed) store.forgetInTx(holderId); },
  };
  /** The hooks on the economy attached now (ECON may attach, hold or re-attach after this module). */
  function syncHooks() {
    const e = closed ? null : econ();
    if (e === hookedEcon) return;
    hookedEcon = e;
    if (!e) return;
    try { e.setErrandHooks?.(hooks); } catch (err) { log('errand_err', { where: 'hooks', err: String(err?.message || err) }); }
    // A merge made while no hooks were on (ECON held, re-attached) left guest rows: settled now.
    try { store.settleMergedGuests(); } catch (err) { log('errand_err', { where: 'settle', err: String(err?.message || err) }); }
  }

  // ---- sockets ----
  const usable = (c) => !!c && !c.closing && !c.closed && c.phase !== 'gone' && (c.ws ? c.ws.readyState === 1 : true);
  const send = (conn, obj) => { try { return usable(conn) ? hub.send(conn, obj) : false; } catch { return false; } };

  function canStudy(conn) {
    if (!hub.auth?.canStudy) return !studentGateEnv;
    try { return !!hub.auth.canStudy(conn); } catch { return false; } // fail closed: a broken check is a visitor
  }

  function entryOf(conn) {
    let e = conns.get(conn.id);
    if (!e || e.conn !== conn) {
      // asked: the socket has sent an errand_ frame (a page with errands); only such a socket is sent states
      e = { conn, bucket: new Bucket(2, 4, now()), asked: false, wrapped: null, orig: null };
      conns.set(conn.id, e);
    }
    return e;
  }

  /** { why: 'closed' | 'wait' } | { holderId } for the socket's current sign-in. */
  function whoIs(conn) {
    if (closed) return { why: 'closed' };
    const e = econ();
    if (!e) return { why: 'closed' };
    let holderId = null;
    try { holderId = e.holderFor(conn); } catch { return { why: 'wait' }; }
    if (holderId == null) return { why: 'wait' };
    return { holderId };
  }

  function holderHas(holderId, kind) {
    try { return Number(econ()?.store?.hasItemKindInTx?.(holderId, kind)) || 0; } catch { return 0; }
  }
  function findsOf(conn, kind) {
    const h = hunt();
    if (!h || typeof kind !== 'string') return 0;
    try { return Number(h.itemCount(conn, kind)) || 0; } catch { return 0; }
  }

  /** Whether an active errand can be handed in now (the marker's bright `?`). */
  function readyOf(conn, holderId, row, spec) {
    if (!spec) return false;
    switch (spec.kind) {
      case 'deliver_prof': return !!row.item_kind && holderHas(holderId, row.item_kind) > 0;
      case 'deliver_place': return row.arrived_at != null && !!row.item_kind && holderHas(holderId, row.item_kind) > 0;
      case 'check': return row.arrived_at != null;
      case 'bring': return huntOn() && findsOf(conn, spec.findKind) >= spec.findNeed;
      default: return false;
    }
  }

  const offerOut = (o, done) => ({
    errandId: o.id, slot: o.slot, kind: o.kind, title: o.title, destLabel: o.destLabel, destPlace: o.destPlace,
    targetProfId: o.targetProfId, itemKind: o.itemKind, findKind: o.findKind, findNeed: o.findNeed, xp: o.xp,
    distanceM: o.distanceM, done,
  });

  function stateFor(conn, who, t = now()) {
    const day = errandDayKey(t);
    if (who.why) {
      return { t: ERRAND_MSG.state, who: 'closed', day, paidToday: 0, paidCap: ERRAND_PAID_WB_PER_DAY, offers: {}, active: [], doneToday: [] };
    }
    const { holderId } = who;
    const hOn = huntOn();
    const doneRows = store.doneOn(holderId, day);
    const doneKey = new Set(doneRows.map((r) => `${r.prof_id}|${r.slot}`));
    const offers = {};
    const todays = new Map();
    for (const pid of PROF_IDS) {
      const list = dailyErrandsFor(pid, day, { huntEnabled: hOn });
      todays.set(pid, list);
      offers[pid] = list.map((o) => offerOut(o, doneKey.has(`${pid}|${o.slot}`)));
    }
    const active = store.activeFor(holderId).map((r) => {
      const spec = errandById(r.errand_id);
      const findHave = spec?.kind === 'bring' ? findsOf(conn, spec.findKind) : 0;
      return {
        errandId: r.errand_id,
        giverId: r.prof_id,
        profId: spec?.kind === 'deliver_prof' ? spec.targetProfId : r.prof_id,
        day: r.day,
        slot: r.slot,
        kind: spec?.kind || null,
        title: spec?.title || null,
        destLabel: spec?.destLabel || null,
        destPlace: spec?.destPlace || null,
        targetProfId: spec?.targetProfId || null,
        itemKind: r.item_kind,
        findKind: spec?.findKind || null,
        findNeed: spec?.findNeed || 0,
        findHave,
        arrived: r.arrived_at != null,
        ready: readyOf(conn, holderId, r, spec),
        xp: spec?.xp || 0,
        distanceM: spec?.distanceM || 0,
      };
    });
    const doneToday = doneRows.map((r) => ({ profId: r.prof_id, slot: r.slot, errandId: todays.get(r.prof_id)?.[r.slot]?.id || null }));
    return {
      t: ERRAND_MSG.state,
      who: canStudy(conn) ? 'student' : 'visitor',
      day,
      paidToday: store.paidCountOn(holderId, day),
      paidCap: ERRAND_PAID_WB_PER_DAY,
      offers,
      active,
      doneToday,
    };
  }

  /** A fresh state to one socket that has asked (or `force`). Never throws. */
  function sendState(conn, force = false) {
    const e = conns.get(conn?.id);
    if (!force && (!e || e.conn !== conn || !e.asked)) return;
    try {
      send(conn, stateFor(conn, whoIs(conn)));
    } catch (err) {
      log('errand_err', { where: 'state', err: String(err?.message || err) });
      send(conn, stateFor(conn, { why: 'closed' }));
    }
  }

  /** A fresh state to every tab of the holder that has asked (and to `first`). */
  function pushState(holderId, first = null) {
    const seen = new Set();
    const list = first ? [first] : [];
    try { for (const c of hub.year.connsOfHolder(holderId) || []) list.push(c); } catch { /* the sender still gets its own */ }
    for (const c of list) {
      if (seen.has(c) || !usable(c)) continue;
      seen.add(c);
      sendState(c, c === first);
    }
  }

  const cfgFrame = (t = now()) => ({ t: ERRAND_MSG.cfg, on: !closed, v: ERRAND_PROTOCOL_V, now: t, day: errandDayKey(t) });

  function reply(conn, req, r) {
    const res = r && typeof r === 'object' ? r : fail('internal');
    const out = { t: ERRAND_MSG.result, req: typeof req === 'string' && req.length <= 32 ? req : null, ok: res.ok === true };
    for (const k of RESULT_KEYS) if (res[k] !== undefined) out[k] = res[k];
    if (!out.ok) stats.refused++;
    send(conn, out);
  }

  // ---- the checks ----
  const isFlying = (conn) => !!(conn?.meta?.broom || hub.fly?.isFlying?.(conn?.id));
  /** On foot (live, grounded, not flying, walked since a teleport): YEAR's footCheck, whose place answer is not used. */
  function onFoot(conn, place, r) {
    if (isFlying(conn)) return false;
    let fc;
    try { fc = hub.year.footCheck(conn, place, r); } catch { return false; }
    return !!fc && (fc.ok === true || fc.code === 'not_at_place');
  }
  const posOf = (conn) => {
    const x = Number(conn?.pos?.x), z = Number(conn?.pos?.z);
    return Number.isFinite(x) && Number.isFinite(z) ? { x, z } : null;
  };
  /** Talking to a professor: on foot and within ERRAND_TALK_REACH_M of where the professor stands. -> null | refusal */
  function talkRefusal(conn, profId) {
    const prof = profSpotById(profId);
    if (!prof) return fail('bad_req');
    if (!onFoot(conn, prof.placeName, FOOT_R)) return fail('must_walk');
    const p = posOf(conn);
    if (!p || Math.hypot(p.x - prof.x, p.z - prof.z) > ERRAND_TALK_REACH_M) return fail('too_far');
    return null;
  }
  /** At an errand's destination on foot (arrival). */
  function atDestination(conn, spec) {
    if (!onFoot(conn, spec.destPlace, spec.destRadius)) return false;
    const p = posOf(conn);
    if (!p) return false;
    const campus = hub.year.campus;
    const known = typeof spec.destPlace === 'string' && !!campus?.placeByName?.get?.(spec.destPlace.toLowerCase());
    if (known && typeof campus.isAtPlace === 'function') {
      try { return !!campus.isAtPlace(spec.destPlace, spec.destRadius, p.x, p.z, ERRAND_PLACE_PAD_M); } catch { return false; }
    }
    return Math.hypot(p.x - spec.destX, p.z - spec.destZ) <= spec.destRadius;
  }

  // ---- actions ----
  const whyCode = (who) => (who.why === 'closed' || who.why === 'wait' ? 'try_later' : who.why);

  /**
   * One request through the economy's errandAction. The economy's own 'retired' (this socket's holder is not the
   * current sign-in, or not settled yet) is our 'try_later'; a 'retired' errand id (fn's own answer) stays 'retired'.
   */
  function act(conn, msg, fn, actOpts) {
    const e = econ();
    if (!e) return fail('try_later');
    let ran = false;
    let r;
    try { r = e.errandAction(conn, msg.req, (ctx) => { ran = true; return fn(ctx); }, actOpts); } catch (err) {
      log('errand_err', { where: msg.t, err: String(err?.message || err) });
      r = fail('internal');
    }
    if (!r || typeof r !== 'object') return fail('internal');
    return r.ok === false && r.code === 'retired' && !ran ? fail('try_later') : r;
  }

  function after(conn, msg, holderId, r) {
    reply(conn, msg.req, r);
    if (r.ok) pushState(holderId, conn);
    else if (r.code !== 'rate' && r.code !== 'bad_req') sendState(conn, true);
  }

  function onAccept(conn, msg) {
    const who = whoIs(conn);
    if (who.why) return reply(conn, msg.req, fail(whyCode(who)));
    const r = act(conn, msg, ({ holderId, now: t, store: es }) => {
      const today = errandDayKey(t);
      if (msg.day !== today) return fail('stale');
      const offer = dailyErrandsFor(msg.profId, today, { huntEnabled: huntOn() })[msg.slot];
      if (!offer || offer.id !== msg.errandId) return fail('stale');
      const no = talkRefusal(conn, msg.profId);
      if (no) return no;
      if (store.isDone(holderId, today, msg.profId, msg.slot)) return fail('already_done');
      if (store.activeCount(holderId) >= ERRAND_MAX_ACTIVE) return fail('max_active');
      if (store.activeForProf(holderId, msg.profId)) return fail('prof_busy');
      if (offer.itemKind) {
        const g = es.errandGrantItemInTx(holderId, offer.itemKind, t, `${today}|${msg.profId}|${msg.slot}`);
        if (!g?.ok) return g || fail('internal');
      }
      store.insertActiveInTx({
        holder: holderId, prof_id: msg.profId, day: today, slot: msg.slot, errand_id: offer.id, accepted_at: t, item_kind: offer.itemKind || null,
      });
      return { ok: true, act: 'accept', errandId: offer.id, giverId: msg.profId, itemKind: offer.itemKind || null };
    });
    if (r.ok) {
      stats.accepts++;
      log('errand_accept', { holder: who.holderId, prof: msg.profId, errand: r.errandId });
      try { hub.funnel?.onErrandAccept?.(conn); } catch { /* the funnel never breaks an errand */ }
    }
    after(conn, msg, who.holderId, r);
  }

  function onHandin(conn, msg) {
    const who = whoIs(conn);
    if (who.why) return reply(conn, msg.req, fail(whyCode(who)));
    // Hunt finds taken for a bring hand-in: returned unless the hand-in committed (a refusal, a throw, a failed commit).
    let taken = null;
    const giveBack = () => {
      if (!taken) return;
      const { kind, n } = taken;
      taken = null;
      let ok = false;
      try { ok = !!hunt()?.returnItems(conn, kind, n); } catch { ok = false; }
      stats.returned++;
      log(ok ? 'errand_finds_returned' : 'errand_finds_return_failed', { holder: who.holderId, kind, n });
    };
    const r = act(conn, msg, ({ holderId, now: t, store: es, yearStore }) => {
      const no = talkRefusal(conn, msg.profId);
      if (no) return no;
      const active = store.activeForProf(holderId, msg.giverId);
      if (!active || active.errand_id !== msg.errandId) return fail('not_active');
      const spec = errandById(active.errand_id);
      if (!spec) return fail('retired');
      const target = spec.kind === 'deliver_prof' ? spec.targetProfId : active.prof_id;
      if (msg.profId !== target) return fail('wrong_prof');
      if ((spec.kind === 'deliver_place' || spec.kind === 'check') && active.arrived_at == null) return fail('not_arrived');
      if (active.item_kind && Number(es.hasItemKindInTx(holderId, active.item_kind)) < 1) return fail('missing_item');
      // The same offer already handed in on this holder (a merged guest's row) completes with nothing paid: no finds taken.
      const already = store.isDone(holderId, active.day, active.prof_id, active.slot);
      if (spec.kind === 'bring' && !already) {
        const h = hunt();
        if (!h) return fail('hunt_off');
        if (findsOf(conn, spec.findKind) < spec.findNeed) return fail('need_finds');
        let n = 0;
        try { n = Number(h.takeItems(conn, spec.findKind, spec.findNeed)) || 0; } catch { n = 0; }
        if (n > 0) taken = { kind: spec.findKind, n };
        if (n < spec.findNeed) { giveBack(); return fail('need_finds'); }
      }
      let res;
      try {
        res = handinWrites({ holderId, t, es, yearStore, active, spec });
      } catch (err) {
        giveBack();
        throw err;
      }
      if (!res?.ok) giveBack();
      return res;
    });
    if (!r.ok) giveBack();
    else taken = null; // committed (or a replayed answer: nothing was taken)
    if (r.ok) {
      stats.handins++;
      log('errand_handin', { holder: who.holderId, prof: r.giverId, errand: r.errandId, xp: r.xp, silver: r.silver, book: !!r.bookKind });
    }
    after(conn, msg, who.holderId, r);
  }

  /** The year.sqlite writes of one hand-in, inside the request's transaction. Refusals roll everything back. */
  function handinWrites({ holderId, t, es, yearStore, active, spec }) {
    if (active.item_kind) {
      const tk = es.errandTakeItemInTx(holderId, active.item_kind, t, `${active.day}|${active.prof_id}|${active.slot}`);
      if (!tk?.ok) return tk || fail('internal');
      if (!tk.removed) return fail('missing_item');
    }
    const paidDay = errandDayKey(t);
    // The same offer already handed in on this holder (a merged guest's errand_done row): the errand completes and
    // pays nothing a second time (no Wolf Bucks, no book, and its deed is already there).
    const already = store.isDone(holderId, active.day, active.prof_id, active.slot);
    const silver = !already && store.paidCountOn(holderId, paidDay) < ERRAND_PAID_WB_PER_DAY ? ERRAND_WB_PER_ERRAND : 0;
    const giver = profSpotById(active.prof_id);
    let bookKind = null;
    if (!already && rollBook() === true && giver) bookKind = es.chooseErrandBookInTx(holderId, giver.depts, bookRng) || null;
    // The YEAR deed of this errand: once per (offer day, professor, slot). A deed already there (a guest's merged in)
    // completes the errand with no XP.
    const deed = yearStore.grantDeedInTx(holderId, `pe:${active.day}:${active.prof_id}:${active.slot}`, spec.xp, 0, t);
    if (deed?.retired) return fail('try_later');
    const xp = deed?.granted ? Math.max(0, Number(deed.xp) || 0) : 0;
    const reward = es.errandRewardInTx(holderId, { silver, bookKind, note: `${paidDay}|${active.day}|${active.prof_id}|${active.slot}`, now: t });
    if (!reward?.ok) return reward || fail('internal');
    if (!already) {
      store.insertDoneInTx({
        holder: holderId, day: active.day, prof_id: active.prof_id, slot: active.slot, completed_at: t, paid_day: paidDay,
        silver: reward.silver, xp, book_kind: reward.bookKind || null,
      });
    }
    if (!store.deleteActiveInTx(holderId, active.prof_id)) throw new Error('errand: the active row went');
    return {
      ok: true, act: 'handin', errandId: active.errand_id, giverId: active.prof_id, xp, silver: reward.silver,
      bookKind: reward.bookKind || null, bookPending: !!reward.bookPending,
    };
  }

  function onAbandon(conn, msg) {
    const who = whoIs(conn);
    if (who.why) return reply(conn, msg.req, fail(whyCode(who)));
    const r = act(conn, msg, ({ holderId, now: t, store: es }) => {
      const active = store.activeForProf(holderId, msg.profId);
      if (!active) return fail('not_active');
      if (!store.deleteActiveInTx(holderId, msg.profId)) return fail('not_active');
      if (active.item_kind) {
        const tk = es.errandTakeItemInTx(holderId, active.item_kind, t, `${active.day}|${active.prof_id}|${active.slot}`);
        if (!tk?.ok) return tk || fail('internal');
      }
      return { ok: true, act: 'abandon', errandId: active.errand_id, giverId: msg.profId, itemKind: active.item_kind || null };
    }, { allowVisitor: true });
    if (r.ok) {
      stats.abandons++;
      for (const k of [...dwell.keys()]) if (k === `${who.holderId}|${msg.profId}`) dwell.delete(k);
      log('errand_abandon', { holder: who.holderId, prof: msg.profId, errand: r.errandId });
    }
    after(conn, msg, who.holderId, r);
  }

  // Raw WS interceptor: true when the frame was an errand_ message and is handled (or deliberately dropped) here.
  function handleRaw(conn, data, isBinary) {
    if (closed || isBinary || conn.closing || conn.closed || conn.phase !== 'live') return false;
    const len = data.length ?? data.byteLength ?? 0;
    if (len > 4096) return false; // far beyond anything of ours: the hub's own limits deal with it
    const str = data.toString('utf8');
    if (!T_RE.test(str)) return false;
    let msg = null;
    try { msg = JSON.parse(str); } catch { msg = null; }
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.t !== 'string' || !msg.t.startsWith('errand_')) return false;

    const t = now();
    // The hub's global bucket first: if it is exhausted, fall through so a flood still scores there.
    if (conn.buckets?.['*'] && !conn.buckets['*'].take(t)) return false;
    conn.lastMsgAt = t;
    conn.bytesIn = (conn.bytesIn || 0) + len;
    if (hub.stats) { hub.stats.msgsIn++; hub.stats.bytesIn += len; }
    stats.frames++;

    const e = entryOf(conn);
    e.asked = true;
    const isAction = ACTIONS.has(msg.t);
    if (!e.bucket.take(t)) { stats.rate++; if (isAction) reply(conn, reqOf(msg), fail('rate')); return true; }
    syncHooks();
    const frame = len > ERRAND_MAX_FRAME ? null : validErrandFrame(msg);
    if (!frame) {
      if (isAction) reply(conn, reqOf(msg), fail('bad_req'));
      else send(conn, { t: 'err', code: 'bad_errand', m: msg.t.slice(0, 24) });
      return true;
    }
    try {
      switch (frame.t) {
        case ERRAND_MSG.hello: send(conn, cfgFrame(t)); sendState(conn, true); break;
        case ERRAND_MSG.accept: onAccept(conn, frame); break;
        case ERRAND_MSG.handin: onHandin(conn, frame); break;
        case ERRAND_MSG.abandon: onAbandon(conn, frame); break;
        default: break;
      }
    } catch (err) {
      log('errand_err', { where: frame.t, err: String(err?.message || err) });
      if (isAction) reply(conn, frame.req, fail('internal'));
    }
    return true;
  }

  function forget(conn) {
    const e = conns.get(conn.id);
    if (e && e.conn === conn) conns.delete(conn.id);
  }

  function onJoin(conn) {
    if (closed || conns.get(conn.id)?.conn === conn) return;
    const e = entryOf(conn);
    const orig = conn.onMsg;
    if (orig && conn.ws) {
      conn.ws.off('message', orig);
      const wrapped = (data, isBinary) => {
        if (handleRaw(conn, data, isBinary)) return;
        orig(data, isBinary);
      };
      conn.onMsg = wrapped;
      conn.ws.on('message', wrapped);
      e.wrapped = wrapped; e.orig = orig;
    }
    conn.ws?.once?.('close', () => forget(conn));
  }

  function unwrap(e) {
    const c = e.conn;
    if (e.wrapped && c?.ws && c.onMsg === e.wrapped) {
      try { c.ws.off('message', e.wrapped); c.onMsg = e.orig; c.ws.on('message', e.orig); } catch { /* the socket is going */ }
    }
    e.wrapped = null; e.orig = null;
  }

  // ---- arrivals (on foot at a destination for ERRAND_DWELL_MS, on any live tab of the holder) ----
  function scanArrivals(t) {
    const e = econ();
    if (!e) { dwell.clear(); return; }
    const byHolder = new Map();
    for (const [id, entry] of conns) {
      const c = entry.conn;
      if (!usable(c) || hub.conns?.get?.(id) !== c) { if (!usable(c)) conns.delete(id); continue; }
      if (c.phase !== 'live') continue;
      let h = null;
      try { h = e.holderFor(c); } catch { h = null; }
      if (h == null) continue;
      if (!byHolder.has(h)) byHolder.set(h, []);
      byHolder.get(h).push(c);
    }
    const seen = new Set();
    for (const [holderId, tabs] of byHolder) {
      let rows;
      try { rows = store.activeFor(holderId); } catch { continue; }
      for (const row of rows) {
        if (row.arrived_at != null) continue;
        const spec = errandById(row.errand_id);
        if (!spec || (spec.kind !== 'deliver_place' && spec.kind !== 'check')) continue;
        const key = `${holderId}|${row.prof_id}`;
        const inside = tabs.some((c) => atDestination(c, spec));
        if (!inside) { dwell.delete(key); continue; }
        seen.add(key);
        if (!dwell.has(key)) { dwell.set(key, t); continue; }
        if (t - dwell.get(key) < ERRAND_DWELL_MS) continue;
        dwell.delete(key);
        let changed = false;
        try { changed = store.markArrived(holderId, row.prof_id, t); } catch (err) { log('errand_err', { where: 'arrive', err: String(err?.message || err) }); }
        if (!changed) continue;
        stats.arrivals++;
        log('errand_arrived', { holder: holderId, prof: row.prof_id, errand: row.errand_id });
        const ev = { t: ERRAND_MSG.event, kind: 'arrived', giverId: row.prof_id, errandId: row.errand_id, place: spec.destLabel };
        for (const c of tabs) send(c, ev);
        pushState(holderId);
      }
    }
    for (const k of [...dwell.keys()]) if (!seen.has(k)) dwell.delete(k);
  }

  function onTick() {
    if (closed) return;
    syncHooks();
    hookYear();
    const t = now();
    const day = errandDayKey(t);
    if (day !== lastDay) {
      lastDay = day;
      for (const e of [...conns.values()]) if (e.asked && usable(e.conn)) sendState(e.conn);
    }
    if (t - lastScanAt >= ARRIVAL_SCAN_MS) {
      lastScanAt = t;
      try { scanArrivals(t); } catch (err) { log('errand_err', { where: 'scan', err: String(err?.message || err) }); }
    }
    if (t - lastSweepAt >= SWEEP_MS) {
      lastSweepAt = t;
      try {
        const n = store.sweep(t);
        if (n) { stats.swept += n; log('errand_sweep', { rows: n }); }
      } catch (err) { log('errand_err', { where: 'sweep', err: String(err?.message || err) }); }
    }
  }

  let unHolder = null;
  function hookYear() {
    if (unHolder || typeof hub.year?.onHolderChange !== 'function') return;
    unHolder = hub.year.onHolderChange((conn) => {
      if (closed || !conn) return;
      const e = conns.get(conn.id);
      if (e && e.conn === conn && e.asked) sendState(conn);
    });
  }
  hookYear();
  let unAuth = null;
  if (typeof hub.auth?.onChange === 'function') {
    try {
      unAuth = hub.auth.onChange((conn) => {
        if (closed || !conn) return;
        const e = conns.get(conn.id);
        if (e && e.conn === conn && e.asked) sendState(conn);
      });
    } catch { unAuth = null; }
  }
  const unJoin = hub.onJoin(onJoin);
  const unTick = hub.onTick(onTick);

  const api = {
    stats,
    store,
    profs: PROF_CAMPUS_SPOTS,
    isOpen: () => !closed && !!econ(),
    /** A fresh errand_state to every tab of the holder that has asked. */
    pushState: (holderId) => pushState(holderId),
    /** Tests: run the tick's checks now. */
    _tick: () => onTick(),
    _internals: { conns, dwell, whoIs, stateFor, syncHooks },
    close() {
      if (closed) return;
      closed = true;
      try { unJoin?.(); } catch { /* ignore */ }
      try { unTick?.(); } catch { /* ignore */ }
      try { unHolder?.(); } catch { /* ignore */ }
      try { unAuth?.(); } catch { /* ignore */ }
      for (const e of conns.values()) unwrap(e);
      conns.clear();
      dwell.clear();
      try { if (hookedEcon && hub.econ === hookedEcon) hookedEcon.setErrandHooks?.(null); } catch { /* ignore */ }
      hookedEcon = null;
      if (hub.errands === api) hub.errands = null;
    },
  };
  hub.errands = api;
  syncHooks();
  for (const c of [...(hub.conns?.values?.() || [])]) onJoin(c);
  return api;
}
