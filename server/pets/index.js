// Companion pets (docs/designs/pets.md, section 5), behind PETS_ENABLED=1 (with YEAR and the economy attached).
// The server is the authority for every price, summon, name, XP point and drop. Every Wolf Buck and Bag item a pet
// action moves goes through the economy (its request table, its ledger, its holder rule), in the same transaction as
// the pet rows.
//
//   Client -> server:  pet_hello   {}                                   ask for pet_state and the nearby pets
//                      pet_buy     {req, kind}                          adopt a Pet Stall pet
//                      pet_summon  {req, itemId, unseal?, mode?}        summon / dismiss / unseal a Bag pet
//                      pet_dismiss {req}                                dismiss the active pet
//                      pet_rename  {req, kind, name}                    name ('' clears) a bonded pet
//   Server -> client:  pet_cfg {on, v}   pet_state {...}   pet_result {req, ok, ...}   pet_levelup {...}
//                      pet_near {entries: [{id, sp, lv, name, fx?}]}    (sp: null = no pet any more)
//
// Frames are taken off the socket before the hub sees them (the conn.onMsg wrapper, as server/broom does): no pet_*
// frame ever reaches the hub. Logs carry holder ids, kinds and numbers only.
import { bool } from '../core/config.js';
import { Bucket } from '../core/ratelimit.js';
import { validateCustomName } from '../core/names.js';
import {
  PET_MAX_FRAME, PET_MSG, PET_PROTOCOL_V, PET_REQ_PREFIX, PET_XP_SOURCES,
  checkPetNameShape, isPetKind, petByKind, petDisplayName, petLevelOfXp, petShopPriceOf, validPetReq,
} from '../../shared/pets.js';
import { PetSchemaError, defaultPetRng, openPetStore } from './store.js';

export const CFG_CHECK_MS = 5000;       // open/closed is re-read and re-told at least this often
export const HOLDER_CHECK_MS = 1000;    // a socket whose holder (or stall nearness) changed gets its state this soon
export const NEAR_SYNC_MS = 1000;       // nearby pets are re-diffed at least this often
export const SWEEP_MS = 60 * 60 * 1000; // orphan rows of deleted holders
export const RENAME_COOLDOWN_MS = 5000;
export const PET_RATE = Object.freeze({ perS: 4, burst: 8 });
/** On-foot metres in an exploration minute that make it a walking minute for the pet. */
export const WALK_MIN_METRES = 5;
/** How long after a level-up nearby players' pet_near entries carry fx (the 3D burst). */
export const LEVELUP_FX_MS = 3000;
const MAX_NAME_INPUT = 64;
const SUMMON_MODES = new Set(['toggle', 'summon', 'dismiss']);
const ACTIONS = new Set([PET_MSG.buy, PET_MSG.summon, PET_MSG.dismiss, PET_MSG.rename]);
// Refusals after which the asking holder's tabs get a fresh state (what they show was out of date).
const REFRESH_CODES = new Set(['pet_already_owned', 'not_enough_silver', 'bag_full', 'no_item', 'not_owned', 'confirm_unseal', 'not_at_place']);

const T_RE = /"t"\s*:\s*"pet_/;
const fail = (code, extra) => (extra ? { ok: false, code, ...extra } : { ok: false, code });

export function isPetsEnabled(env = process.env) {
  return bool(env?.PETS_ENABLED, false);
}

/**
 * opts: { force, now, petRng, chatStore } (tests). With PETS_ENABLED off returns an inert handle and touches nothing.
 * On, it attaches and opens as soon as YEAR and an unheld economy with the pet seams are there; until then (and on a
 * refused schema) every socket is told pet_cfg {on: false} and every action refuses pets_off.
 */
export function attachPets(hub, env = process.env, opts = {}) {
  if (!opts.force && !isPetsEnabled(env)) return { on: false, close() {} };

  const now = typeof opts.now === 'function' ? opts.now : () => Date.now();
  const petRng = typeof opts.petRng === 'function' ? opts.petRng : defaultPetRng;
  const log = (ev, data) => { try { hub.log?.(ev, data); } catch { /* a log line never fails an action */ } };

  const conns = new Map();    // conn.id -> entry
  const rates = new Map();    // holder id (or 'c:<conn id>' before one is known) -> Bucket
  const renameAt = new Map(); // holder id -> time of its last committed rename
  const fxUntil = new Map();  // holder id -> until when its pet_near entries carry fx
  const stats = { frames: 0, buys: 0, summons: 0, dismisses: 0, renames: 0, refused: 0, rate: 0, levelUps: 0, walkXp: 0, swept: 0, errors: 0 };
  let closed = false;
  let store = null;
  let storeYear = null;
  let refused = false;
  let hookedEcon = null;
  let unhookEcon = null;
  let hookedYear = null;
  let unFlow = null;
  let unHolder = null;
  let lastOpen = null;
  let lastCfgAt = -Infinity;
  let lastHolderAt = -Infinity;
  let lastNearAt = -Infinity;
  const queued = new Map(); // holder id -> { levels: Map<kind, res>, study }
  let flushScheduled = false;

  const err = (where, e) => { stats.errors++; log('pet_err', { where, err: String(e?.message || e) }); };

  // ---- open or closed ----
  function ensureStore() {
    const ys = hub.year?.store;
    if (!ys?.db || typeof ys.tx !== 'function') return null;
    if (store && storeYear === ys) return store;
    if (refused) return null;
    try {
      store = openPetStore({ yearStore: ys, now, petRng, log });
      storeYear = ys;
    } catch (e) {
      store = null;
      if (e instanceof PetSchemaError) { refused = true; log('pets_off', { why: 'schema', err: e.message }); } else err('store', e);
    }
    return store;
  }

  const econOk = () => {
    const e = hub.econ;
    return !!e && !hub.econHeld && !!e.store && typeof e.runPetRequest === 'function' && typeof e.holderFor === 'function'
      && typeof e.setPetHooks === 'function';
  };

  const hookCallbacks = {
    onXpResult: (h) => queue(h),
    onLevelUp: (h, res) => queue(h, res),
    onStateChanged: (h, why) => queue(h, null, why === 'study_bonus'),
  };

  function ensureHooks() {
    const econ = hub.econ;
    if (hookedEcon === econ && unhookEcon) return true;
    if (unhookEcon) { try { unhookEcon(); } catch { /* the old economy is gone */ } }
    unhookEcon = null; hookedEcon = null;
    try {
      const d = econ.setPetHooks(store.buildEconHooks(hookCallbacks));
      unhookEcon = typeof d === 'function' ? d : () => { try { econ.setPetHooks(null); } catch { /* gone */ } };
      hookedEcon = econ;
      return true;
    } catch (e) { err('hooks', e); return false; }
  }

  function hookYear() {
    const y = hub.year;
    if (!y || hookedYear === y) return;
    try { unFlow?.(); } catch { /* old YEAR */ }
    try { unHolder?.(); } catch { /* old YEAR */ }
    hookedYear = y;
    unFlow = typeof y.onPetFlow === 'function' ? y.onPetFlow(onFlow) : null;
    unHolder = typeof y.onHolderChange === 'function' ? y.onHolderChange(onHolderChanged) : null;
  }

  /** Pets are open: YEAR and the economy (attached, not held, with its pet seams) are there and our schema opened. */
  function isOpen() {
    if (closed || !hub.year?.store?.db || !econOk()) return false;
    if (!ensureStore()) return false;
    hookYear();
    return ensureHooks();
  }

  // ---- sockets ----
  const usable = (c) => !!c && !c.closing && !c.closed && c.phase !== 'gone';
  const send = (conn, obj) => { try { return usable(conn) ? hub.send(conn, obj) : false; } catch { return false; } };
  const cfgFrame = (on) => ({ t: PET_MSG.cfg, on, v: PET_PROTOCOL_V });
  const holderOf = (conn) => { try { return hub.econ?.holderFor?.(conn) ?? null; } catch { return null; } };
  const atStall = (conn) => { try { return !!hub.econ?.atPetStall?.(conn); } catch { return false; } };
  const keyOf = (conn) => `${typeof conn.account?.pid === 'string' ? conn.account.pid : ''}|${hub.year?.holderIdOf?.(conn) ?? ''}`;

  function entryOf(conn) {
    let e = conns.get(conn.id);
    if (!e || e.conn !== conn) {
      // asked: the socket has sent a pet_ frame (a page with pets on); only such a socket gets states and nearby pets
      e = { conn, asked: false, key: null, atStall: null, sentNear: new Map(), wrapped: null, orig: null };
      conns.set(conn.id, e);
    }
    return e;
  }

  function stateFrame(conn) {
    if (!isOpen()) return { t: PET_MSG.state, ok: false, why: 'pets_off' };
    const h = holderOf(conn);
    if (h == null) return { t: PET_MSG.state, ok: false, why: 'wait' };
    const s = store.stateOf(h, now());
    return { t: PET_MSG.state, ok: true, active: s.active, owned: s.owned, dailyXp: s.dailyXp, dailyCap: s.dailyCap, atStall: atStall(conn) };
  }

  function pushState(conn) {
    const e = entryOf(conn);
    let f;
    try { f = stateFrame(conn); } catch (x) { err('state', x); f = { t: PET_MSG.state, ok: false, why: 'wait' }; }
    e.atStall = f.ok ? f.atStall : null;
    send(conn, f);
  }

  /** Every asked tab of a holder (and `first`, the asking one) gets a fresh state. */
  function pushHolder(holderId, first = null) {
    if (holderId == null) return;
    const seen = new Set();
    if (first && conns.get(first.id)?.conn === first && usable(first)) { seen.add(first); pushState(first); }
    for (const e of conns.values()) {
      if (!e.asked || seen.has(e.conn) || !usable(e.conn)) continue;
      if (holderOf(e.conn) !== holderId) continue;
      seen.add(e.conn);
      pushState(e.conn);
    }
  }

  // ---- nearby pets ----
  const chatStore = () => opts.chatStore || hub.chat?._internals?.store || null;
  /** The viewer has blocked the pet's owner (chat's list): the viewer sees the species name only. Unreadable: blocked. */
  function blocked(viewer, owner) {
    const ownerPid = (typeof owner.account?.pid === 'string' && owner.account.pid) || owner.meta?.s2?.guestPid || null;
    if (!ownerPid) return false;
    try {
      const vPid = typeof viewer.account?.pid === 'string' ? viewer.account.pid : null;
      if (vPid) {
        const cs = chatStore();
        return cs?.q?.blockHas ? !!cs.q.blockHas.get(vPid, ownerPid) : false;
      }
      const gb = viewer.meta?.s2?.guestBlocks;
      return !!(gb && typeof gb.has === 'function' && gb.has(ownerPid));
    } catch { return true; }
  }

  function nearInfo(other, cache, stale) {
    const h = holderOf(other);
    if (h == null) return null;
    if (cache.has(h)) return cache.get(h);
    let info = null;
    try {
      const a = store.peekActive(h);
      if (a?.stale) stale.add(h);
      else if (a) info = { holderId: h, kind: a.kind, sp: a.species, lv: a.level, display: a.display };
    } catch (x) { err('near', x); }
    cache.set(h, info);
    return info;
  }

  function syncNear(e, cache, stale) {
    const viewer = e.conn;
    if (!e.asked || !usable(viewer)) return;
    const known = viewer.known instanceof Set ? viewer.known : new Set();
    const out = [];
    const t = now();
    for (const id of known) {
      if (id === viewer.id) continue;
      const other = conns.get(id)?.conn;
      const live = other && usable(other) && (!hub.conns || hub.conns.get(id) === other);
      const info = live ? nearInfo(other, cache, stale) : null;
      const prev = e.sentNear.get(id);
      if (!info) {
        if (prev !== undefined) { e.sentNear.delete(id); out.push({ id, sp: null }); }
        continue;
      }
      const name = blocked(viewer, other) ? petByKind(info.kind).name : info.display;
      const key = `${info.sp}|${info.lv}|${name}`;
      if (prev === key) continue;
      e.sentNear.set(id, key);
      const ent = { id, sp: info.sp, lv: info.lv, name };
      if ((fxUntil.get(info.holderId) || 0) > t) ent.fx = true;
      out.push(ent);
    }
    for (const id of [...e.sentNear.keys()]) {
      if (!known.has(id)) { e.sentNear.delete(id); out.push({ id, sp: null }); }
    }
    if (out.length) send(viewer, { t: PET_MSG.near, entries: out });
  }

  /** Diff every asked socket's nearby pets against what it was sent. Stale active rows found on the way are cleared. */
  function syncAllNear() {
    if (closed || !isOpen()) return;
    const cache = new Map();
    const stale = new Set();
    for (const e of conns.values()) {
      try { syncNear(e, cache, stale); } catch (x) { err('near', x); }
    }
    for (const h of stale) {
      try { store.validActive(h); } catch (x) { err('stale', x); }
      pushHolder(h);
    }
  }

  // ---- after-commit work from hooks and walking ----
  // Hooks run inside the economy's or YEAR's transaction: they only queue here, and the queue is sent after the
  // current task (the commit) has finished. A level-up is re-read from the database before it is told, so one whose
  // transaction rolled back is never sent.
  function queue(holderId, levelRes = null, study = false) {
    if (holderId == null || closed) return;
    let q = queued.get(holderId);
    if (!q) { q = { levels: new Map(), study: false }; queued.set(holderId, q); }
    if (levelRes?.leveledUp && isPetKind(levelRes.kind)) {
      const prev = q.levels.get(levelRes.kind);
      if (!prev || prev.level < levelRes.level) q.levels.set(levelRes.kind, levelRes);
    }
    if (study) q.study = true;
    if (!flushScheduled) { flushScheduled = true; setImmediate(flush); }
  }

  function flush() {
    flushScheduled = false;
    if (closed) { queued.clear(); return; }
    const batch = [...queued.entries()];
    queued.clear();
    if (!isOpen()) return;
    for (const [h, q] of batch) {
      for (const res of q.levels.values()) {
        try {
          const o = store.ownedRow(h, res.kind);
          if (!o || petLevelOfXp(o.xp).level < res.level) continue;
          stats.levelUps++;
          fxUntil.set(h, now() + LEVELUP_FX_MS);
          const frame = {
            t: PET_MSG.levelup, kind: res.kind, species: petByKind(res.kind).species, name: petDisplayName(res.kind, o.name),
            level: res.level, wbBonus: res.wbBonus, xpBonusPct: res.xpBonusPct,
          };
          for (const e of conns.values()) if (e.asked && usable(e.conn) && holderOf(e.conn) === h) send(e.conn, frame);
          log('pet_levelup', { holder: h, kind: res.kind, level: res.level });
        } catch (x) { err('levelup', x); }
      }
      if (q.study) { try { hub.econ?.syncYear?.(h, 'pet'); } catch (x) { err('sync_year', x); } }
      pushHolder(h);
    }
    syncAllNear();
  }

  function onFlow(holderId, { footMetres = 0, at } = {}) {
    if (closed || !isOpen() || !(Number(footMetres) >= WALK_MIN_METRES)) return;
    const t = Number.isFinite(at) ? at : now();
    const r = store.guardedInTx('walk', () => store.awardXpInTx(holderId, PET_XP_SOURCES.walkMin, { source: 'walk', walkMin: true, at: t }), null);
    if (r?.gained > 0) { stats.walkXp += r.gained; queue(holderId, r.leveledUp ? r : null); }
  }

  function onHolderChanged(conn) {
    if (closed || !conn) return;
    const e = conns.get(conn.id);
    if (!e || e.conn !== conn) return;
    e.key = keyOf(conn);
    if (e.asked) pushState(conn);
    syncAllNear();
  }

  // ---- actions ----
  function reply(conn, req, r) {
    const out = { t: PET_MSG.result, req: typeof req === 'string' && req.length <= 32 ? req : null, ...(r && typeof r === 'object' ? r : fail('internal')) };
    if (!out.ok) stats.refused++;
    send(conn, out);
  }

  /**
   * One mutating request through the economy (its holder rule, join step, request table and replay), `fn` inside its
   * transaction. `pre` refuses before anything runs; `after` runs once after a commit that ran now (never on a replay).
   */
  function act(conn, msg, { pre = null, fn, after = null }) {
    const req = msg.req;
    if (!isOpen()) return reply(conn, req, fail('pets_off'));
    if (!validPetReq(req)) return reply(conn, req, fail('bad_args'));
    const no = pre ? pre() : null;
    if (no) return reply(conn, req, no);
    let ranNow = false;
    let out = null;
    try {
      out = hub.econ.runPetRequest(conn, PET_REQ_PREFIX + req, (holderId) => { ranNow = true; return fn(holderId, now()); });
    } catch (x) { err('request', x); out = null; }
    let r = out && typeof out === 'object' && out.result && typeof out.result === 'object' ? out.result : fail('internal');
    if (r.ok === true && typeof r.act !== 'string') r = fail('bad_args'); // a stored result that is not ours
    const holderId = out?.holderId ?? holderOf(conn);
    if (r.ok === true && ranNow && !out?.replay && after) { try { after(holderId, r); } catch (x) { err('after', x); } }
    reply(conn, req, r);
    if (holderId != null && (r.ok === true || REFRESH_CODES.has(r.code))) pushHolder(holderId, conn);
    if (r.ok === true) syncAllNear();
  }

  const econStore = () => hub.econ.store;

  function onBuy(conn, msg) {
    const { kind } = msg;
    act(conn, msg, {
      pre: () => (typeof kind !== 'string' ? fail('bad_args') : petShopPriceOf(kind) == null ? fail('not_for_sale') : null),
      fn: (holderId, at) => {
        const es = econStore();
        if (typeof es?.petBuyInTx !== 'function') return fail('pets_off');
        if (!hub.econ.atPetStall?.(conn)) return fail('not_at_place');
        const spec = petByKind(kind);
        const bound = !spec.tradeable;
        if (bound && store.hasBoundBagSeal(holderId, kind)) return fail('pet_already_owned');
        const r = es.petBuyInTx(holderId, kind, { bound });
        if (!r?.ok) return r && typeof r === 'object' ? r : fail('internal');
        if (bound) store.ensureOwnedInTx(holderId, kind, at);
        return { ok: true, act: 'buy', kind, price: r.price ?? petShopPriceOf(kind), bound, itemId: r.itemId ?? null };
      },
      after: (holderId, r) => { stats.buys++; log('pet_buy', { holder: holderId, kind: r.kind, price: r.price }); },
    });
  }

  function onSummon(conn, msg) {
    const { itemId, unseal, mode } = msg;
    act(conn, msg, {
      pre: () => {
        if (!Number.isSafeInteger(itemId) || itemId <= 0) return fail('bad_args');
        if (unseal !== undefined && typeof unseal !== 'boolean') return fail('bad_args');
        if (mode !== undefined && !SUMMON_MODES.has(mode)) return fail('bad_args');
        return null;
      },
      fn: (holderId, at) => {
        const row = store.bagPetItem(holderId, itemId);
        if (!row || row.place !== 'bag' || !isPetKind(row.kind)) return fail('no_item');
        const kind = row.kind;
        if (Number(row.bound) === 1) {
          store.ensureOwnedInTx(holderId, kind, at);
          const cur = store.validActiveInTx(holderId);
          if (mode === 'dismiss' || (mode !== 'summon' && cur?.kind === kind)) {
            store.clearActiveInTx(holderId);
            return { ok: true, act: 'dismiss', kind };
          }
          store.setActiveInTx(holderId, kind, at);
          return { ok: true, act: 'summon', kind };
        }
        if (mode === 'dismiss') return fail('no_item'); // a sealed pet is never the active one
        if (store.hasBoundBagSeal(holderId, kind)) return fail('pet_already_owned');
        if (unseal !== true) return fail('confirm_unseal', { kind });
        const es = econStore();
        if (typeof es?.bindItemInTx !== 'function') return fail('pets_off');
        const b = es.bindItemInTx(holderId, itemId);
        if (!b?.ok) return b && typeof b === 'object' ? b : fail('internal');
        store.ensureOwnedInTx(holderId, kind, at);
        store.setActiveInTx(holderId, kind, at);
        return { ok: true, act: 'summon', kind, unsealed: true };
      },
      after: (holderId, r) => {
        if (r.act === 'summon') stats.summons++; else stats.dismisses++;
        log('pet_summon', { holder: holderId, kind: r.kind, act: r.act, unsealed: !!r.unsealed });
      },
    });
  }

  function onDismiss(conn, msg) {
    act(conn, msg, {
      fn: (holderId) => {
        const had = store.peekActive(holderId);
        store.clearActiveInTx(holderId);
        return { ok: true, act: 'dismiss', kind: had && !had.stale ? had.kind : null };
      },
      after: () => { stats.dismisses++; },
    });
  }

  function onRename(conn, msg) {
    const { kind, name } = msg;
    let finalName = '';
    act(conn, msg, {
      pre: () => {
        if (!isPetKind(kind) || typeof name !== 'string' || name.length > MAX_NAME_INPUT) return fail('bad_args');
        if (name.trim() === '') { finalName = ''; return null; }
        const shape = checkPetNameShape(name);
        if (!shape.ok) return fail('bad_name', { reason: shape.code });
        const v = validateCustomName(name, { allowGuestTag: true });
        if (!v.ok) return fail('bad_name', { reason: v.code });
        finalName = typeof v.name === 'string' ? v.name : shape.name;
        return null;
      },
      fn: (holderId, at) => {
        const last = renameAt.get(holderId);
        if (last != null && at - last < RENAME_COOLDOWN_MS) return fail('rename_cooldown', { waitMs: RENAME_COOLDOWN_MS - (at - last) });
        if (!store.hasBoundBagSeal(holderId, kind) || !store.ownedRow(holderId, kind)) return fail('not_owned');
        store.setNameInTx(holderId, kind, finalName, at);
        return { ok: true, act: 'rename', kind, name: finalName };
      },
      after: (holderId) => { renameAt.set(holderId, now()); stats.renames++; },
    });
  }

  function onHello(conn) {
    const open = isOpen();
    send(conn, cfgFrame(open)); // the cfg again first: the client's code may load after the cfg sent at join
    if (!open) return;
    const e = entryOf(conn);
    e.key = keyOf(conn);
    pushState(conn);
    e.sentNear.clear(); // a hello asks for the whole picture again
    const stale = new Set();
    syncNear(e, new Map(), stale);
    for (const h of stale) { try { store.validActive(h); } catch (x) { err('stale', x); } pushHolder(h); }
  }

  function rateTake(conn, t) {
    const k = holderOf(conn) ?? `c:${conn.id}`;
    let b = rates.get(k);
    if (!b) { b = new Bucket(PET_RATE.perS, PET_RATE.burst, t); rates.set(k, b); }
    return b.take(t);
  }

  // Raw WS interceptor: true when the frame was a pet_ message and is handled (or deliberately dropped) here.
  function handleRaw(conn, data, isBinary) {
    if (closed || isBinary || conn.closing || conn.closed || conn.phase !== 'live') return false;
    const len = data?.length ?? data?.byteLength ?? 0;
    if (len > 4096) return false; // far beyond anything of ours: the hub's own limits deal with it
    const str = typeof data === 'string' ? data : data.toString('utf8');
    if (!T_RE.test(str)) return false;
    let msg = null;
    try { msg = JSON.parse(str); } catch { msg = null; }
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.t !== 'string' || !msg.t.startsWith('pet_')) return false;

    const t = now();
    // The hub's global bucket first: if it is exhausted, fall through so a flood still scores there.
    if (conn.buckets?.['*'] && !conn.buckets['*'].take(t)) return false;
    conn.lastMsgAt = t;
    conn.bytesIn = (conn.bytesIn || 0) + len;
    if (hub.stats) { hub.stats.msgsIn = (hub.stats.msgsIn || 0) + 1; hub.stats.bytesIn = (hub.stats.bytesIn || 0) + len; }
    stats.frames++;

    const e = entryOf(conn);
    e.asked = true;
    const isAction = ACTIONS.has(msg.t);
    if (len > PET_MAX_FRAME) { reply(conn, msg.req, fail('bad_args')); return true; }
    if (!rateTake(conn, t)) { stats.rate++; if (isAction) reply(conn, msg.req, fail('rate')); return true; }
    try {
      switch (msg.t) {
        case PET_MSG.hello: onHello(conn); break;
        case PET_MSG.buy: onBuy(conn, msg); break;
        case PET_MSG.summon: onSummon(conn, msg); break;
        case PET_MSG.dismiss: onDismiss(conn, msg); break;
        case PET_MSG.rename: onRename(conn, msg); break;
        default: reply(conn, msg.req, fail('bad_args')); break; // an unknown pet_ type is answered here, never by the hub
      }
    } catch (x) {
      err(msg.t, x);
      if (isAction) reply(conn, msg.req, fail('internal'));
    }
    return true;
  }

  function forget(conn) {
    const e = conns.get(conn.id);
    if (e && e.conn === conn) conns.delete(conn.id);
    for (const o of conns.values()) o.sentNear.delete(conn.id);
  }

  function onJoin(conn) {
    if (closed || conns.get(conn.id)?.conn === conn) return;
    const e = entryOf(conn);
    e.key = keyOf(conn);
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
    send(conn, cfgFrame(isOpen()));
  }

  function unwrap(e) {
    const c = e.conn;
    if (e.wrapped && c?.ws && c.onMsg === e.wrapped) {
      try { c.ws.off('message', e.wrapped); c.onMsg = e.orig; c.ws.on('message', e.orig); } catch { /* the socket is going */ }
    }
    e.wrapped = null; e.orig = null;
  }

  function onTick() {
    if (closed) return;
    const t = now();
    if (t - lastCfgAt >= CFG_CHECK_MS) {
      lastCfgAt = t;
      const open = isOpen();
      if (open !== lastOpen) {
        lastOpen = open;
        for (const e of conns.values()) {
          send(e.conn, cfgFrame(open));
          e.sentNear.clear();
          if (e.asked) pushState(e.conn);
        }
      }
    }
    if (t - lastHolderAt >= HOLDER_CHECK_MS) {
      lastHolderAt = t;
      const open = isOpen();
      let changed = false;
      for (const [id, e] of conns) {
        const c = e.conn;
        if (!usable(c) || (hub.conns && hub.conns.get(id) !== c)) { forget(c); continue; }
        const key = keyOf(c);
        if (key !== e.key) {
          e.key = key;
          changed = true;
          if (e.asked) pushState(c);
          continue;
        }
        if (open && e.asked && e.atStall !== null && atStall(c) !== e.atStall) pushState(c);
      }
      if (changed) syncAllNear();
    }
    if (t - lastNearAt >= NEAR_SYNC_MS) {
      lastNearAt = t;
      syncAllNear();
      for (const [h, at] of renameAt) if (t - at >= RENAME_COOLDOWN_MS) renameAt.delete(h);
      for (const [h, until] of fxUntil) if (until <= t) fxUntil.delete(h);
      for (const [k, b] of rates) if (b.full(t)) rates.delete(k);
    }
  }

  function sweep() {
    if (closed || !isOpen()) return 0;
    try {
      const n = store.sweepOrphans();
      if (n) { stats.swept += n; log('pet_sweep', { rows: n }); }
      return n;
    } catch (x) { err('sweep', x); return 0; }
  }
  const sweepTimer = setInterval(sweep, SWEEP_MS);
  sweepTimer.unref?.();

  const unJoin = hub.onJoin(onJoin);
  const unTick = hub.onTick(onTick);

  const api = {
    get on() { return isOpen(); },
    get store() { return ensureStore(); },
    get refused() { return refused; },
    stats,
    isOpen,
    /** Tests: run the tick's checks now / send what the hooks queued now / sweep now. */
    _tick: () => onTick(),
    _flush: () => flush(),
    _sweep: () => sweep(),
    _internals: { conns, syncAllNear, onFlow },
    close() {
      if (closed) return;
      closed = true;
      clearInterval(sweepTimer);
      try { unJoin?.(); } catch { /* hub gone */ }
      try { unTick?.(); } catch { /* hub gone */ }
      try { unFlow?.(); } catch { /* YEAR gone */ }
      try { unHolder?.(); } catch { /* YEAR gone */ }
      try { unhookEcon?.(); } catch { /* economy gone */ }
      unhookEcon = null; hookedEcon = null;
      for (const e of conns.values()) { unwrap(e); send(e.conn, cfgFrame(false)); }
      conns.clear();
      queued.clear();
      if (hub.pets === api) hub.pets = null;
    },
  };
  hub.pets = api;
  lastOpen = isOpen();
  lastCfgAt = now();
  for (const c of [...(hub.conns?.values?.() || [])]) onJoin(c);
  return api;
}
