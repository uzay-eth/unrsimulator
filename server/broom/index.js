// The Broom Master (docs/designs/broom-master.md, section 5): six woods and +0..+9 upgrades, behind BROOM_UPGRADES=1.
// The server is the authority for every price, roll and level. Every Wolf Buck it takes is one row of the economy's
// ledger (kind 'broom'), written through the economy's own spendFor in the same transaction as the roll and the level.
//
//   Client -> server:  broom_hello {}                              ask for the state (also when the panel opens)
//                      broom_buy   {req, wood}                     buy a wood
//                      broom_up    {req, wood, lv, fails, kind}    one press of +; lv/fails are what the player was shown
//                      broom_equip {req, wood}                     ride an owned wood
//   Server -> client:  broom_cfg {on, v}   broom_state {...}   broom_result {req, ok, ...}
//
// Signed-in players only: a guest gets broom_state {ok:false, why:'guest'} and every action refused. Nothing here ever
// grants Wolf Bucks or items. Logs carry holder ids, wood ids and numbers only.
import crypto from 'node:crypto';
import { bool } from '../core/config.js';
import { Bucket } from '../core/ratelimit.js';
import { KIND_IDS } from '../../shared/hunt.js';
import {
  BROOM_MAX_FRAME, BROOM_MSG, BROOM_REQ_PREFIX, BROOM_REQ_RE, MAX_LEVEL, STARTER_WOOD,
  attemptOf, isFails, isLevel, payKindOk, priceOf, resolveAttempt, woodById, woodIndex,
} from '../../shared/broom.js';
import { BroomSchemaError, openBroomStore } from './store.js';

export const BROOM_PROTOCOL_V = 1;
export const CFG_CHECK_MS = 5000;      // open/closed is re-read and re-told at least this often
export const HOLDER_CHECK_MS = 1000;   // a socket whose holder changed gets its state at least this soon
export const SWEEP_MS = 10 * 60 * 1000;
/** Simulated students ride one of these at +0, by their id: never the two costly woods, never a glow. */
export const AMBIENT_WOODS = Object.freeze(['pine', 'aspen', 'juniper', 'sage']);

const T_RE = /"t"\s*:\s*"broom_/;
const fail = (code, extra) => (extra ? { ok: false, code, ...extra } : { ok: false, code });

export function isBroomUpgradesEnabled(env = process.env) {
  return bool(env?.BROOM_UPGRADES, false);
}

export function attachBroom(hub, env = process.env, opts = {}) {
  if (!opts.force && !isBroomUpgradesEnabled(env)) return null;

  const now = typeof opts.now === 'function' ? opts.now : () => Date.now();
  // Two independent whole numbers in 0..9999 per press. Tests pass their own.
  const roll = typeof opts.roll === 'function' ? opts.roll : () => crypto.randomInt(10000);
  const log = (ev, data) => { try { hub.log?.(ev, data); } catch { /* a log line never fails an action */ } };

  const conns = new Map(); // conn.id -> entry
  const stats = { frames: 0, presses: 0, buys: 0, equips: 0, refused: 0, rate: 0, takeFailed: 0, swept: 0 };
  let closed = false;
  let store = null;         // opened on first use, once YEAR is there
  let storeRefused = false; // another schema under broom_* names: stay closed, write nothing, say it once
  let lastOpen = null;
  let lastCfgAt = -Infinity;
  let lastHolderAt = -Infinity;
  let lastSweepAt = now();  // the first sweep is one period after the start

  // ---- open or closed ----
  function ensureStore() {
    if (store || storeRefused) return store;
    const yearStore = hub.year?.store;
    if (!yearStore?.db) return null;
    try {
      store = openBroomStore({ yearStore, now });
    } catch (err) {
      if (err instanceof BroomSchemaError) { storeRefused = true; log('broom_off', { why: 'schema', err: err.message }); } else log('broom_err', { where: 'store', err: String(err?.message || err) });
      store = null;
    }
    return store;
  }
  const econ = () => (hub.econ && typeof hub.econ.spendFor === 'function' && typeof hub.econ.holderFor === 'function' ? hub.econ : null);
  const hunt = () => (hub.hunt && typeof hub.hunt.takeItems === 'function' && typeof hub.hunt.itemCount === 'function' ? hub.hunt : null);
  /** The Master is open: YEAR and the economy attached (not held), the hunt there to take finds, our schema opened. */
  function isOpen() {
    if (closed || !hub.year || !econ() || !hunt()) return false;
    return !!ensureStore();
  }

  // ---- sockets ----
  const usable = (c) => !!c && !c.closing && !c.closed && c.phase !== 'gone';
  const send = (conn, obj) => { try { return usable(conn) ? hub.send(conn, obj) : false; } catch { return false; } };
  const isFlying = (conn) => !!(conn?.meta?.broom || hub.fly?.isFlying?.(conn?.id));

  function entryOf(conn) {
    let e = conns.get(conn.id);
    if (!e || e.conn !== conn) {
      // asked: the socket has sent a broom_ frame (a page with the panel); only such a socket is sent states
      e = { conn, bucket: new Bucket(2, 4, now()), asked: false, sent: false, sentFor: undefined, key: null, skin: null, wrapped: null, orig: null };
      conns.set(conn.id, e);
    }
    return e;
  }

  /**
   * Who the socket is for the Master right now: { why } | { holderId }. 'closed', 'wait' (no holder for the current
   * sign-in yet) and 'guest' are the three ways of not being served.
   */
  function whoIs(conn) {
    if (!isOpen()) return { why: 'closed' };
    let holderId = null;
    let who = null;
    try {
      holderId = econ().holderFor(conn);
      if (holderId != null) who = hub.econ.store.holderIdentity(holderId);
    } catch { return { why: 'wait' }; }
    if (holderId == null || !who || who.retired) return { why: 'wait' };
    if (who.kind !== 'account') return { why: 'guest' };
    return { holderId };
  }

  function stateFor(conn, who) {
    if (who.why) return { t: BROOM_MSG.state, ok: false, why: who.why };
    const s = store.stateOf(who.holderId);
    let wb = 0;
    try { wb = Number(hub.econ.store.stateOf(who.holderId)?.silver) || 0; } catch { wb = 0; }
    const finds = {};
    const h = hunt();
    for (const k of KIND_IDS) {
      let n = 0;
      try { n = Number(h.itemCount(conn, k)) || 0; } catch { n = 0; }
      if (n > 0) finds[k] = n;
    }
    return { t: BROOM_MSG.state, ok: true, eq: s.eq, owned: s.owned, wb, finds };
  }

  /** The skin others see for this socket's holder; null for the plain starter at +0 (and for anyone not served). */
  function skinFor(who) {
    if (who.why) return null;
    const s = store.skinOf(who.holderId);
    return s.wood === STARTER_WOOD && s.level === 0 ? null : s;
  }
  const sameSkin = (a, b) => (a?.wood || null) === (b?.wood || null) && (a?.level || 0) === (b?.level || 0);

  /**
   * Bring the socket up to date with who it is now. A state is sent when `force` (a hello, the answer to an action),
   * or, to a socket that has asked before, when what it was last sent a state for (a holder, or a way of not being
   * served) has changed. The skin others see is kept for every socket, asked or not. -> who
   */
  function sync(conn, force = false) {
    const e = entryOf(conn);
    let who;
    try { who = whoIs(conn); } catch (err) { log('broom_err', { where: 'who', err: String(err?.message || err) }); who = { why: 'wait' }; }
    const tag = who.why ? `!${who.why}` : who.holderId;
    let skin = null;
    try {
      if (force || (e.asked && (!e.sent || e.sentFor !== tag))) {
        const frame = stateFor(conn, who);
        e.sent = true; e.sentFor = tag;
        send(conn, frame);
      }
      skin = skinFor(who);
    } catch (err) {
      // a state that cannot be read is no state: the socket is told to wait, and the next frame or tick tries again
      log('broom_err', { where: 'state', err: String(err?.message || err) });
      e.sent = false; e.sentFor = undefined;
      send(conn, { t: BROOM_MSG.state, ok: false, why: 'wait' });
      who = { why: 'wait' };
    }
    if (!sameSkin(e.skin, skin)) {
      e.skin = skin;
      if (isFlying(conn)) { try { hub.fly?.reskin?.(conn); } catch { /* cosmetic */ } }
    }
    return who;
  }

  /** A fresh state to every tab of the holder (each with its own hunt bag), after something of the holder's changed. */
  function pushHolder(holderId, first = null) {
    const seen = new Set();
    const list = [];
    if (first) list.push(first);
    try { for (const c of hub.year.connsOfHolder(holderId) || []) list.push(c); } catch { /* the sender still gets its own */ }
    for (const c of list) {
      if (seen.has(c) || !usable(c) || conns.get(c.id)?.conn !== c) continue;
      seen.add(c);
      sync(c, true);
    }
  }

  const cfgFrame = (on) => ({ t: BROOM_MSG.cfg, on, v: BROOM_PROTOCOL_V });

  // ---- actions ----
  function reply(conn, req, r) {
    const out = { t: BROOM_MSG.result, req: typeof req === 'string' && req.length <= 32 ? req : null, ...(r && typeof r === 'object' ? r : fail('internal')) };
    if (!out.ok) stats.refused++;
    send(conn, out);
  }

  // The economy's own refusals, in the Master's words: its "this holder is not the current sign-in, or is not settled
  // yet" is our 'wait'. Everything else it says (not_enough_silver, rate, stale_req, internal) is passed on.
  const fromEcon = (r) => (r && r.ok === false && r.code === 'retired' ? fail('wait') : r);

  /**
   * One request through the economy: its holder rule, its lock, its rate bucket and its replay, then `fn` inside its
   * transaction. -> { r, ran } where ran says fn ran now (false: a stored result was replayed, or nothing ran).
   */
  function spend(conn, req, fn) {
    let ran = false;
    let r;
    try {
      r = hub.econ.spendFor(conn, BROOM_REQ_PREFIX + req, (holderId, pay) => { ran = true; return fn(holderId, pay); });
    } catch (err) {
      log('broom_err', { where: 'spend', err: String(err?.message || err) });
      r = fail('internal');
    }
    if (!r || typeof r !== 'object') r = fail('internal');
    if (r.ok && !ran && (typeof r.act !== 'string' || !woodById(r.wood))) return { r: fail('bad_args'), ran: false }; // a stored result that is not ours
    return { r: fromEcon(r), ran: ran && r.ok === true };
  }

  function takeFinds(conn, kind, n, holderId) {
    let taken = 0;
    try { taken = Number(hunt()?.takeItems(conn, kind, n)) || 0; } catch { taken = 0; }
    if (taken !== n) { stats.takeFailed++; log('broom_take_failed', { holder: holderId, kind, n }); }
  }

  function onUp(conn, msg) {
    const who = sync(conn);
    if (who.why) return reply(conn, msg.req, fail(who.why));
    const { req, wood, lv, fails, kind } = msg;
    if (typeof req !== 'string' || !BROOM_REQ_RE.test(req) || !woodById(wood) || !isLevel(lv) || !isFails(fails) || typeof kind !== 'string' || kind.length > 16) {
      return reply(conn, req, fail('bad_args'));
    }
    let cost = null;
    const { r, ran } = spend(conn, req, (holderId, pay) => {
      if (isFlying(conn)) return fail('flying');
      const b = store.broomOf(holderId, wood);
      if (!b.owned) return fail('not_owned');
      if (b.level >= MAX_LEVEL) return fail('max_level');
      if (b.level !== lv || b.fails !== fails) return fail('stale');
      const a = attemptOf(wood, b.level, b.fails);
      if (!a || !payKindOk(wood, b.level, kind)) return fail('bad_args');
      const have = Number(hunt().itemCount(conn, kind)) || 0;
      if (have < a.finds) return fail('no_finds', { kind, need: a.finds, have });
      // No number is drawn for a press that cannot be paid (pay() below is still what decides and charges).
      if ((Number(hub.econ.store.stateOf(holderId)?.silver) || 0) < a.wb) return fail('not_enough_silver');
      const r1 = roll();
      const r2 = roll();
      const res = resolveAttempt(b.level, b.fails, r1, r2);
      if (!res) throw new Error('broom: the roll was not a roll');
      const paid = pay(a.wb, `up ${wood} ${b.level} ${res.outcome} ${r1}/${a.ok} ${r2}/${a.dropOnFail} ${kind}`);
      if (!paid?.ok) return paid || fail('internal');
      store.setInTx(holderId, wood, res.level, res.fails);
      cost = { holderId, kind, finds: a.finds };
      return { ok: true, act: 'up', wood, from: b.level, to: res.level, outcome: res.outcome, r1, need: a.ok, r2, drop: a.dropOnFail, kind, wb: a.wb };
    });
    // The finds go only after the commit, and only for a press that ran now (never for a replayed answer).
    if (ran && cost) {
      takeFinds(conn, cost.kind, cost.finds, cost.holderId);
      stats.presses++;
      log('broom_up', { holder: cost.holderId, wood: r.wood, from: r.from, to: r.to, outcome: r.outcome });
    }
    reply(conn, req, r);
    if (r.ok || r.code === 'stale' || r.code === 'no_finds' || r.code === 'not_enough_silver') pushHolder(who.holderId, conn);
  }

  function onBuy(conn, msg) {
    const who = sync(conn);
    if (who.why) return reply(conn, msg.req, fail(who.why));
    const { req, wood } = msg;
    const price = priceOf(wood);
    if (typeof req !== 'string' || !BROOM_REQ_RE.test(req) || !price) return reply(conn, req, fail('bad_args'));
    let cost = null;
    const { r, ran } = spend(conn, req, (holderId, pay) => {
      if (isFlying(conn)) return fail('flying');
      if (store.broomOf(holderId, wood).owned) return fail('owned');
      const have = Number(hunt().itemCount(conn, price.kind)) || 0;
      if (have < price.finds) return fail('no_finds', { kind: price.kind, need: price.finds, have });
      const paid = pay(price.wb, `buy ${wood}`);
      if (!paid?.ok) return paid || fail('internal');
      if (!store.addInTx(holderId, wood)) throw new Error('broom: a wood that was not owned is owned');
      cost = { holderId, kind: price.kind, finds: price.finds };
      return { ok: true, act: 'buy', wood, wb: price.wb, kind: price.kind };
    });
    if (ran && cost) {
      takeFinds(conn, cost.kind, cost.finds, cost.holderId);
      stats.buys++;
      log('broom_buy', { holder: cost.holderId, wood });
    }
    reply(conn, req, r);
    if (r.ok || r.code === 'owned' || r.code === 'no_finds' || r.code === 'not_enough_silver') pushHolder(who.holderId, conn);
  }

  function onEquip(conn, msg) {
    const who = sync(conn);
    if (who.why) return reply(conn, msg.req, fail(who.why));
    const { wood } = msg;
    if (!woodById(wood)) return reply(conn, msg.req, fail('bad_args'));
    if (isFlying(conn)) return reply(conn, msg.req, fail('flying'));
    let ok = false;
    try { ok = store.equip(who.holderId, wood); } catch (err) { log('broom_err', { where: 'equip', err: String(err?.message || err) }); return reply(conn, msg.req, fail('internal')); }
    if (!ok) return reply(conn, msg.req, fail('not_owned'));
    stats.equips++;
    reply(conn, msg.req, { ok: true, act: 'equip', wood });
    pushHolder(who.holderId, conn);
  }

  // Raw WS interceptor: true when the frame was a broom_ message and is handled (or deliberately dropped) here.
  function handleRaw(conn, data, isBinary) {
    if (closed || isBinary || conn.closing || conn.closed || conn.phase !== 'live') return false;
    const len = data.length ?? data.byteLength ?? 0;
    if (len > 4096) return false; // far beyond anything of ours: the hub's own limits deal with it
    const str = data.toString('utf8');
    if (!T_RE.test(str)) return false;
    let msg = null;
    try { msg = JSON.parse(str); } catch { msg = null; }
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.t !== 'string' || !msg.t.startsWith('broom_')) return false;

    const t = now();
    // The hub's global bucket first: if it is exhausted, fall through so a flood still scores there.
    if (conn.buckets?.['*'] && !conn.buckets['*'].take(t)) return false;
    conn.lastMsgAt = t;
    conn.bytesIn = (conn.bytesIn || 0) + len;
    if (hub.stats) { hub.stats.msgsIn++; hub.stats.bytesIn += len; }
    stats.frames++;

    const e = entryOf(conn);
    e.asked = true;
    const isAction = msg.t === BROOM_MSG.buy || msg.t === BROOM_MSG.up || msg.t === BROOM_MSG.equip;
    if (!e.bucket.take(t)) { stats.rate++; if (isAction) reply(conn, msg.req, fail('rate')); return true; }
    if (len > BROOM_MAX_FRAME) { if (isAction) reply(conn, msg.req, fail('bad_args')); return true; }
    try {
      switch (msg.t) {
        // the cfg again first: the client's code may load after the cfg sent at join
        case BROOM_MSG.hello: send(conn, cfgFrame(isOpen())); sync(conn, true); break;
        case BROOM_MSG.up: onUp(conn, msg); break;
        case BROOM_MSG.buy: onBuy(conn, msg); break;
        case BROOM_MSG.equip: onEquip(conn, msg); break;
        default: break; // an unknown broom_ type is swallowed, so it never reaches the hub as 'unknown'
      }
    } catch (err) {
      log('broom_err', { where: msg.t, err: String(err?.message || err) });
      if (isAction) reply(conn, msg.req, fail('internal'));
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
    send(conn, cfgFrame(isOpen()));
  }

  function unwrap(e) {
    const c = e.conn;
    if (e.wrapped && c?.ws && c.onMsg === e.wrapped) {
      try { c.ws.off('message', e.wrapped); c.onMsg = e.orig; c.ws.on('message', e.orig); } catch { /* the socket is going */ }
    }
    e.wrapped = null; e.orig = null;
  }

  // The cheap part of "who is this socket": it changes exactly when the sign-in or YEAR's holder of the socket does.
  const keyOf = (conn) => `${typeof conn.account?.pid === 'string' ? conn.account.pid : ''}|${hub.year?.holderIdOf?.(conn) ?? ''}`;

  function onTick() {
    if (closed) return;
    hookYear(); // YEAR may attach after this module: its holder changes are taken as soon as it is there
    const t = now();
    if (t - lastCfgAt >= CFG_CHECK_MS) {
      lastCfgAt = t;
      const open = isOpen();
      if (open !== lastOpen) {
        lastOpen = open;
        for (const e of conns.values()) { send(e.conn, cfgFrame(open)); sync(e.conn); }
      }
    }
    if (t - lastHolderAt >= HOLDER_CHECK_MS) {
      lastHolderAt = t;
      for (const [id, e] of conns) {
        const c = e.conn;
        if (!usable(c) || hub.conns.get(id) !== c) { conns.delete(id); continue; }
        const key = keyOf(c);
        if (key === e.key) continue;
        e.key = key;
        sync(c);
      }
    }
    if (t - lastSweepAt >= SWEEP_MS) {
      lastSweepAt = t;
      if (isOpen()) {
        try {
          const n = store.sweep();
          if (n) { stats.swept += n; log('broom_sweep', { rows: n }); }
        } catch (err) { log('broom_err', { where: 'sweep', err: String(err?.message || err) }); }
      }
    }
  }

  let unHolder = null;
  function hookYear() {
    if (unHolder || typeof hub.year?.onHolderChange !== 'function') return;
    unHolder = hub.year.onHolderChange((conn) => { if (!closed && conn && conns.get(conn.id)?.conn === conn) sync(conn); });
  }
  hookYear();
  const unJoin = hub.onJoin(onJoin);
  const unTick = hub.onTick(onTick);

  const api = {
    stats,
    isOpen,
    /**
     * For the broom relay (server/fly): what a flyer's broom looks like to others, as the two wire fields
     * { w, lv }, or null for the plain starter. A simulated student gets one of the four everyday woods at +0.
     */
    skinOf(flyer) {
      if (closed || !flyer) return null;
      if (hub.bots?.get?.(flyer.id) === flyer) {
        if (!isOpen()) return null;
        const n = Number.isInteger(flyer.id) ? Math.abs(flyer.id) : [...String(flyer.id)].reduce((s, ch) => (s * 31 + ch.charCodeAt(0)) >>> 0, 7);
        const wood = AMBIENT_WOODS[n % AMBIENT_WOODS.length];
        return wood === STARTER_WOOD ? null : { w: woodIndex(wood), lv: 0 };
      }
      const e = conns.get(flyer.id);
      if (!e || e.conn !== flyer || !e.skin || !isOpen()) return null;
      return { w: woodIndex(e.skin.wood), lv: e.skin.level };
    },
    /** Tests: run the tick's checks now. */
    _tick: () => onTick(),
    _internals: { conns, sync, whoIs, store: () => ensureStore() },
    close() {
      if (closed) return;
      closed = true;
      unJoin?.(); unTick?.(); unHolder?.();
      for (const e of conns.values()) { unwrap(e); send(e.conn, cfgFrame(false)); }
      conns.clear();
      if (hub.broom === api) hub.broom = null;
    },
  };
  hub.broom = api;
  lastOpen = isOpen();
  lastCfgAt = now();
  for (const c of [...hub.conns.values()]) onJoin(c);
  return api;
}
