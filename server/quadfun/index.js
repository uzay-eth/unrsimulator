// Quad Attractions (docs/designs/quad-attractions.md section 4), behind QUAD_FUN=1 (with YEAR and the economy attached).
// The server is the authority for every claw play (cap, price, prize), food buff, tip, the tip board and the group
// dance. Every Wolf Buck and Bag item an action moves goes through the economy (its request table, its ledger, its
// holder rule) in the same transaction as the quadfun rows. The Photo Booth is client-only and never reaches here.
//
//   Client -> server:  qf_hello      {}                     ask for qf_cfg, qf_state and the dance
//                      qf_claw       {req}                  one claw play (CLAW_COST WB, one bound keepsake)
//                      qf_food       {req, itemId}          one food truck item (its buff, refreshed, never stacked)
//                      qf_tip        {req, amount}          tip Juno 1..500 WB (BUSKER_TIP_DAILY_CAP a Reno day)
//                      qf_dance_join {active}               join / leave Juno's group dance
//   Server -> client:  qf_cfg {on, v, profErrands}   qf_state {...}   qf_result {req, action, ok, ...}
//                      qf_board {day, board: [{rank, name, total}]}   (per socket: blocked or unknown tippers masked)
//                      qf_dance {bpm, epochMs, dancers: [{id}]}       (connection ids only, never names)
//
// Frames are taken off the socket before the hub sees them (the conn.onMsg wrapper, as server/pets does): no qf_*
// frame ever reaches the hub while this module is attached. Logs carry holder ids, kinds and numbers only.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bool } from '../core/config.js';
import { Bucket } from '../core/ratelimit.js';
import { renoDayKey } from '../../shared/academics.js';
import { quadFrame, quadOutline } from '../../shared/quad-hub.js';
import {
  BUSKER_BOARD_LIMIT, BUSKER_BPM, BUSKER_DANCE_IDLE_MS, BUSKER_DANCE_LEAVE_M, BUSKER_DANCE_RADIUS_M, BUSKER_MASKED_NAME,
  QF_MAX_FRAME, QF_MSG, QF_PROTOCOL_V, QF_REQ_PREFIX, QUADFUN_ATTRACTIONS, QUADFUN_SERVER_REACH_M,
  foodById, quadFunAllSpotsFor, validQuadFunReq, validTipAmount,
} from '../../shared/quadfun.js';
import { QuadFunSchemaError, defaultClawRng, openQuadFunStore } from './store.js';

export const CFG_CHECK_MS = 5000;        // open/closed is re-read and re-told at least this often
export const BOARD_SYNC_MS = 5000;       // every asked socket's board is re-rendered (names, blocks, a new day) this often
export const DANCE_CHECK_MS = 500;       // dancers who walked away or went idle leave this soon
export const SWEEP_MS = 60 * 60 * 1000;  // the hourly sweep (off-period merges, orphans, retention)
export const QF_RATE = Object.freeze({ perS: 4, burst: 8 });
export const QF_DANCE_RATE = Object.freeze({ perS: 4, burst: 6 });
const ACTIONS = new Map([[QF_MSG.claw, 'claw'], [QF_MSG.food, 'food'], [QF_MSG.tip, 'tip']]);
// Refusals after which the asking holder's tabs get a fresh state (what they show was out of date).
const REFRESH_CODES = new Set(['claw_cap', 'tip_cap', 'not_enough_silver', 'bag_full', 'not_at_place']);
const T_RE = /"t"\s*:\s*"qf_/;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const WORLD_FILE = path.resolve(HERE, '../../public/data/world.json');
const fail = (code, extra) => (extra ? { ok: false, code, ...extra } : { ok: false, code });

export function isQuadFunEnabled(env = process.env) {
  return bool(env?.QUAD_FUN, false);
}

/** Every accepted place of every attraction in world coordinates: Map id -> [{ x, z }] (empty without the lawn). */
export function quadFunWorldSpots(ring) {
  const out = new Map();
  const f = quadFrame(ring);
  for (const id of QUADFUN_ATTRACTIONS) {
    if (!f) { out.set(id, []); continue; }
    out.set(id, quadFunAllSpotsFor(id).map((s) => { const [x, z] = f.toWorld(s.lx, s.lz); return Object.freeze({ x, z }); }));
  }
  return out;
}

/** The least horizontal distance from (x, z) to any accepted place of an attraction (Infinity when it has none). */
export function distToQuadFun(spots, id, x, z) {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return Infinity;
  let best = Infinity;
  for (const p of spots.get(id) || []) best = Math.min(best, Math.hypot(x - p.x, z - p.z));
  return best;
}

function loadRing(opts) {
  if (Array.isArray(opts.ring)) return opts.ring;
  try {
    const world = opts.world || JSON.parse(readFileSync(opts.worldFile || WORLD_FILE, 'utf8'));
    return quadOutline(world);
  } catch { return null; }
}

/**
 * opts: { force, now, rng, chatStore, profErrands, world | ring | worldFile, atSpot(conn, id) } (tests). With QUAD_FUN
 * off returns an inert handle and touches nothing. On, it opens as soon as YEAR and an unheld economy with the quadfun
 * seams are there; until then (and on a refused schema) every socket is told qf_cfg {on: false} and every action
 * refuses quadfun_off.
 */
export function attachQuadFun(hub, env = process.env, opts = {}) {
  if (!opts.force && !isQuadFunEnabled(env)) return { on: false, close() {} };

  const now = typeof opts.now === 'function' ? opts.now : () => Date.now();
  const rng = typeof opts.rng === 'function' ? opts.rng : defaultClawRng;
  const profErrands = typeof opts.profErrands === 'boolean' ? opts.profErrands : bool(env?.PROF_ERRANDS, false);
  const log = (ev, data) => { try { hub.log?.(ev, data); } catch { /* a log line never fails an action */ } };
  const spots = quadFunWorldSpots(loadRing(opts));
  const busker = (spots.get('busker') || [])[0] || null;

  const conns = new Map();   // conn.id -> entry
  const rates = new Map();   // holder id (or 'c:<conn id>') -> Bucket
  const danceRates = new Map(); // conn.id -> Bucket
  const dancers = new Map(); // conn.id -> { conn, lastAt }
  const epochMs = Math.floor(now() / 1000) * 1000; // the shared beat's zero; fixed for this attach
  const stats = { frames: 0, claws: 0, foods: 0, tips: 0, tipWb: 0, refused: 0, rate: 0, swept: 0, errors: 0, danceJoins: 0 };
  let closed = false;
  let store = null;
  let storeYear = null;
  let refused = false;
  let hookedEcon = null;
  let unhookEcon = null;
  let lastOpen = null;
  let lastCfgAt = -Infinity;
  let lastBoardAt = -Infinity;
  let lastDanceAt = -Infinity;
  let sweptOnce = false;
  let danceKey = '';

  const err = (where, e) => { stats.errors++; log('quadfun_err', { where, err: String(e?.message || e) }); };

  // ---- open or closed ----
  function ensureStore() {
    const ys = hub.year?.store;
    if (!ys?.db || typeof ys.tx !== 'function') return null;
    if (store && storeYear === ys) return store;
    if (refused) return null;
    try {
      store = openQuadFunStore({ yearStore: ys, now, rng, log });
      storeYear = ys;
      sweptOnce = false;
    } catch (e) {
      store = null;
      if (e instanceof QuadFunSchemaError) { refused = true; log('quadfun_off', { why: 'schema', err: e.message }); } else err('store', e);
    }
    return store;
  }

  const econOk = () => {
    const e = hub.econ;
    return !!e && !hub.econHeld && !!e.store && typeof e.runQuadFunRequest === 'function' && typeof e.setQuadFunHooks === 'function'
      && typeof e.store.quadfunSpendInTx === 'function' && typeof e.holderFor === 'function';
  };

  function ensureHooks() {
    const econ = hub.econ;
    if (hookedEcon === econ && unhookEcon) return true;
    if (unhookEcon) { try { unhookEcon(); } catch { /* the old economy is gone */ } }
    unhookEcon = null; hookedEcon = null;
    try {
      const d = econ.setQuadFunHooks(store.buildEconHooks());
      unhookEcon = typeof d === 'function' ? d : () => { try { econ.setQuadFunHooks(null); } catch { /* gone */ } };
      hookedEcon = econ;
      return true;
    } catch (e) { err('hooks', e); return false; }
  }

  /** Open: YEAR and the economy (attached, not held, with its quadfun seams) are there and our schema opened. */
  function isOpen() {
    if (closed || !hub.year?.store?.db || !econOk()) return false;
    if (!ensureStore()) return false;
    if (!ensureHooks()) return false;
    if (!sweptOnce) { sweptOnce = true; sweep(); } // the startup sweep: merges and deletions made while QUAD_FUN was off
    return true;
  }

  // ---- sockets ----
  const usable = (c) => !!c && !c.closing && !c.closed && c.phase !== 'gone';
  const live = (c) => usable(c) && (!hub.conns || hub.conns.get(c.id) === c);
  const send = (conn, obj) => { try { return usable(conn) ? hub.send(conn, obj) : false; } catch { return false; } };
  const cfgFrame = (on) => ({ t: QF_MSG.cfg, on, v: QF_PROTOCOL_V, profErrands });
  const holderOf = (conn) => { try { return hub.econ?.holderFor?.(conn) ?? null; } catch { return null; } };

  function entryOf(conn) {
    let e = conns.get(conn.id);
    if (!e || e.conn !== conn) {
      // asked: the socket has sent a qf_ frame (a page with the attractions on); only such a socket gets states,
      // boards and the dance
      e = { conn, asked: false, boardKey: null, wrapped: null, orig: null };
      conns.set(conn.id, e);
    }
    return e;
  }

  /** The on-foot rule (YEAR) on the Quad and within QUADFUN_SERVER_REACH_M of either accepted place of the attraction. */
  function atSpot(conn, id) {
    if (typeof opts.atSpot === 'function') { try { return opts.atSpot(conn, id) === true; } catch { return false; } }
    let foot = null;
    try { foot = hub.year?.footCheck?.(conn, 'The Quad', Infinity); } catch { foot = null; }
    if (!foot?.ok) return false;
    return distToQuadFun(spots, id, Number(conn?.pos?.x), Number(conn?.pos?.z)) <= QUADFUN_SERVER_REACH_M;
  }

  // ---- the tip board: names resolved live per viewer, blocked or unknown tippers masked ----
  const chatStore = () => opts.chatStore || hub.chat?._internals?.store || null;
  const chatOn = () => !!(opts.chatStore || hub.chat);

  /** A tipper's live name and pid: a live tab's name, else the account's stored name (chat), else unknown. */
  function tipperOf(holderId) {
    const info = store.holderInfo(holderId);
    if (!info || info.retired) return { name: null, pid: null };
    let tabs = [];
    try { tabs = hub.year?.connsOfHolder?.(holderId) || []; } catch { tabs = []; }
    const tab = tabs.find((c) => usable(c) && typeof c.name === 'string' && c.name);
    if (info.kind === 'account') {
      if (tab) return { name: tab.name, pid: info.pid };
      try {
        const row = chatStore()?.q?.accByPid?.get?.(info.pid);
        if (row && !row.deleted && typeof row.name === 'string' && row.name) return { name: row.name, pid: info.pid };
      } catch { /* unreadable: masked */ }
      return { name: null, pid: info.pid };
    }
    if (!tab) return { name: null, pid: null };
    const gp = tab.meta?.s2?.guestPid;
    return { name: tab.name, pid: typeof gp === 'string' && gp ? gp : null };
  }

  /** The viewer has blocked the tipper (chat's list). Fails closed: an unreadable list, or a pid it cannot check, masks. */
  function blocked(viewer, tipperPid) {
    if (!chatOn()) return false; // no chat module: there are no block lists
    if (!tipperPid) return true;
    try {
      const vPid = typeof viewer.account?.pid === 'string' ? viewer.account.pid : null;
      if (vPid) {
        const cs = chatStore();
        if (!cs?.q?.blockHas) return true;
        return !!cs.q.blockHas.get(vPid, tipperPid);
      }
      const gb = viewer.meta?.s2?.guestBlocks;
      if (gb == null) return false; // a guest's list lives on its socket and is made on its first block
      return typeof gb.has === 'function' ? !!gb.has(tipperPid) : true;
    } catch { return true; }
  }

  function boardFor(viewer, day, rows, cache) {
    return rows.map((r, i) => {
      let t = cache.get(r.holder);
      if (!t) { t = tipperOf(r.holder); cache.set(r.holder, t); }
      const name = t.name && !blocked(viewer, t.pid) ? t.name : BUSKER_MASKED_NAME;
      return { rank: i + 1, name, total: r.total };
    });
  }

  function syncBoards(force = false) {
    if (closed || !isOpen()) return;
    const day = renoDayKey(now());
    let rows;
    try { rows = store.boardRows(day, BUSKER_BOARD_LIMIT); } catch (x) { err('board', x); return; }
    const cache = new Map();
    for (const e of conns.values()) {
      if (!e.asked || !usable(e.conn)) continue;
      try {
        const board = boardFor(e.conn, day, rows, cache);
        const key = JSON.stringify([day, board]);
        if (!force && key === e.boardKey) continue;
        e.boardKey = key;
        send(e.conn, { t: QF_MSG.board, day, board });
      } catch (x) { err('board', x); }
    }
  }

  // ---- the group dance ----
  const danceFrame = () => ({ t: QF_MSG.dance, bpm: BUSKER_BPM, epochMs, dancers: [...dancers.keys()].sort().map((id) => ({ id })) });
  const toBusker = (conn) => (busker ? Math.hypot(Number(conn?.pos?.x) - busker.x, Number(conn?.pos?.z) - busker.z) : Infinity);

  function broadcastDance() {
    const key = [...dancers.keys()].sort().join(',');
    if (key === danceKey) return;
    danceKey = key;
    const f = danceFrame();
    for (const e of conns.values()) if (e.asked && usable(e.conn)) send(e.conn, f);
  }

  function joinDance(conn) {
    if (!live(conn) || !(toBusker(conn) <= BUSKER_DANCE_RADIUS_M)) return false;
    const had = dancers.has(conn.id);
    dancers.set(conn.id, { conn, lastAt: now() });
    if (!had) stats.danceJoins++;
    broadcastDance();
    return true;
  }

  function leaveDance(connId) {
    if (!dancers.delete(connId)) return;
    broadcastDance();
  }

  function checkDancers() {
    const t = now();
    for (const [id, d] of dancers) {
      if (!live(d.conn) || !(toBusker(d.conn) <= BUSKER_DANCE_LEAVE_M) || t - d.lastAt > BUSKER_DANCE_IDLE_MS) dancers.delete(id);
    }
    broadcastDance();
  }

  function onExpression(conn, msg) {
    if (closed || !conn || !msg || msg.t !== 'em') return;
    if (msg.e === 'dance') { if (isOpen()) joinDance(conn); return; }
    leaveDance(conn.id); // any other emote ends the dance
  }

  // ---- state ----
  function stateFrame(conn) {
    if (!isOpen()) return { t: QF_MSG.state, ok: false, why: 'quadfun_off' };
    const h = holderOf(conn);
    if (h == null) return { t: QF_MSG.state, ok: false, why: 'wait' };
    const t = now();
    const s = store.stateOf(h, t);
    const rows = store.boardRows(s.day, BUSKER_BOARD_LIMIT);
    const d = danceFrame();
    return {
      t: QF_MSG.state, ok: true, now: t, day: s.day, profErrands, clawLeft: s.clawLeft, clawCap: s.clawCap, clawCost: s.clawCost,
      collection: s.collection, buffs: s.buffs, tippedToday: s.tippedToday, tipDailyCap: s.tipDailyCap,
      board: boardFor(conn, s.day, rows, new Map()), dance: { bpm: d.bpm, epochMs: d.epochMs, dancers: d.dancers },
    };
  }

  function pushState(conn) {
    let f;
    try { f = stateFrame(conn); } catch (x) { err('state', x); f = { t: QF_MSG.state, ok: false, why: 'wait' }; }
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

  // ---- actions ----
  function reply(conn, req, action, r) {
    const out = {
      t: QF_MSG.result, req: typeof req === 'string' && req.length <= 32 ? req : null, action,
      ...(r && typeof r === 'object' ? r : fail('internal')),
    };
    out.action = action;
    if (!out.ok) stats.refused++;
    send(conn, out);
  }

  /**
   * One mutating request through the economy (its holder rule, join step, rate, request table and replay), `fn` inside
   * its transaction. `pre` refuses before anything runs; `after` runs once after a commit that ran now (never on a replay).
   */
  function act(conn, msg, action, { pre = null, fn, after = null }) {
    const req = msg.req;
    const raw = typeof req === 'string' && req.startsWith(QF_REQ_PREFIX) ? req.slice(QF_REQ_PREFIX.length) : req;
    if (!isOpen()) return reply(conn, req, action, fail('quadfun_off'));
    if (!validQuadFunReq(raw)) return reply(conn, req, action, fail('bad_args'));
    const no = pre ? pre() : null;
    if (no) return reply(conn, req, action, no);
    let out = null;
    try {
      out = hub.econ.runQuadFunRequest(conn, raw, (holderId) => fn(holderId, now()));
    } catch (x) { err('request', x); out = null; }
    let r = out && typeof out === 'object' && out.result && typeof out.result === 'object' ? out.result : fail('internal');
    if (r.ok === true && r.action !== action) r = fail('bad_args'); // a stored answer to another action under this id
    const holderId = out?.holderId ?? holderOf(conn);
    if (r.ok === true && !out?.replay && after) { try { after(holderId, r); } catch (x) { err('after', x); } }
    reply(conn, req, action, r);
    if (holderId != null && (r.ok === true || REFRESH_CODES.has(r.code))) pushHolder(holderId, conn);
  }

  const spendFor = (holderId) => (o) => hub.econ.store.quadfunSpendInTx(holderId, o);

  function onClaw(conn, msg) {
    act(conn, msg, 'claw', {
      fn: (holderId, at) => {
        if (!atSpot(conn, 'claw')) return fail('not_at_place');
        return store.clawPlayInTx(holderId, { at, spend: spendFor(holderId) });
      },
      after: (holderId, r) => { stats.claws++; log('quadfun_claw', { holder: holderId, prize: r.prize, left: r.clawLeft }); },
    });
  }

  function onFood(conn, msg) {
    const { itemId } = msg;
    act(conn, msg, 'food', {
      pre: () => (foodById(itemId) ? null : fail('bad_args')),
      fn: (holderId, at) => {
        if (!atSpot(conn, 'truck')) return fail('not_at_place');
        return store.foodBuyInTx(holderId, itemId, { at, spend: spendFor(holderId) });
      },
      after: (holderId, r) => { stats.foods++; log('quadfun_food', { holder: holderId, item: r.itemId }); },
    });
  }

  function onTip(conn, msg) {
    const { amount } = msg;
    act(conn, msg, 'tip', {
      pre: () => (validTipAmount(amount) ? null : fail('bad_args')),
      fn: (holderId, at) => {
        if (!atSpot(conn, 'busker')) return fail('not_at_place');
        return store.tipInTx(holderId, amount, { at, spend: spendFor(holderId) });
      },
      after: (holderId, r) => { stats.tips++; stats.tipWb += r.amount; log('quadfun_tip', { holder: holderId, amount: r.amount }); syncBoards(); },
    });
  }

  function onDanceJoin(conn, msg) {
    if (!isOpen()) return;
    if (typeof msg.active !== 'boolean') return;
    const t = now();
    let b = danceRates.get(conn.id);
    if (!b) { b = new Bucket(QF_DANCE_RATE.perS, QF_DANCE_RATE.burst, t); danceRates.set(conn.id, b); }
    if (!b.take(t)) { stats.rate++; return; }
    if (msg.active) joinDance(conn); else leaveDance(conn.id);
  }

  function onHello(conn) {
    const open = isOpen();
    send(conn, cfgFrame(open)); // the cfg again first: the client's code may load after the cfg sent at join
    if (!open) return;
    const e = entryOf(conn);
    pushState(conn);
    e.boardKey = null;
    send(conn, danceFrame());
    syncBoards();
  }

  function rateTake(conn, t) {
    const k = holderOf(conn) ?? `c:${conn.id}`;
    let b = rates.get(k);
    if (!b) { b = new Bucket(QF_RATE.perS, QF_RATE.burst, t); rates.set(k, b); }
    return b.take(t);
  }

  // Raw WS interceptor: true when the frame was a qf_ message and is handled (or deliberately dropped) here.
  function handleRaw(conn, data, isBinary) {
    if (closed || isBinary || conn.closing || conn.closed || conn.phase !== 'live') return false;
    const len = data?.length ?? data?.byteLength ?? 0;
    if (len > 4096) return false; // far beyond anything of ours: the hub's own limits deal with it
    const str = typeof data === 'string' ? data : data.toString('utf8');
    if (!T_RE.test(str)) return false;
    let msg = null;
    try { msg = JSON.parse(str); } catch { msg = null; }
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.t !== 'string' || !msg.t.startsWith('qf_')) return false;

    const t = now();
    // The hub's global bucket first: if it is exhausted, fall through so a flood still scores there.
    if (conn.buckets?.['*'] && !conn.buckets['*'].take(t)) return false;
    conn.lastMsgAt = t;
    conn.bytesIn = (conn.bytesIn || 0) + len;
    if (hub.stats) { hub.stats.msgsIn = (hub.stats.msgsIn || 0) + 1; hub.stats.bytesIn = (hub.stats.bytesIn || 0) + len; }
    stats.frames++;

    const e = entryOf(conn);
    e.asked = true;
    const action = ACTIONS.get(msg.t) || null;
    if (len > QF_MAX_FRAME) { if (action) reply(conn, msg.req, action, fail('bad_args')); return true; }
    if (!rateTake(conn, t)) { stats.rate++; if (action) reply(conn, msg.req, action, fail('rate')); return true; }
    try {
      switch (msg.t) {
        case QF_MSG.hello: onHello(conn); break;
        case QF_MSG.claw: onClaw(conn, msg); break;
        case QF_MSG.food: onFood(conn, msg); break;
        case QF_MSG.tip: onTip(conn, msg); break;
        case QF_MSG.danceJoin: onDanceJoin(conn, msg); break;
        default: reply(conn, msg.req, null, fail('bad_args')); break; // an unknown qf_ type is answered here, never by the hub
      }
    } catch (x) {
      err(msg.t, x);
      if (action) reply(conn, msg.req, action, fail('internal'));
    }
    return true;
  }

  function forget(conn) {
    const e = conns.get(conn.id);
    if (e && e.conn === conn) conns.delete(conn.id);
    danceRates.delete(conn.id);
    if (dancers.get(conn.id)?.conn === conn) leaveDance(conn.id);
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

  function onTick() {
    if (closed) return;
    const t = now();
    if (t - lastCfgAt >= CFG_CHECK_MS) {
      lastCfgAt = t;
      const open = isOpen();
      if (open !== lastOpen) {
        lastOpen = open;
        if (!open) dancers.clear();
        for (const e of conns.values()) {
          send(e.conn, cfgFrame(open));
          e.boardKey = null;
          if (e.asked) pushState(e.conn);
        }
      }
      for (const [id, e] of conns) if (!live(e.conn)) forget(e.conn), conns.delete(id);
      for (const [k, b] of rates) if (b.full(t)) rates.delete(k);
    }
    if (t - lastDanceAt >= DANCE_CHECK_MS) { lastDanceAt = t; checkDancers(); }
    if (t - lastBoardAt >= BOARD_SYNC_MS) { lastBoardAt = t; syncBoards(); }
  }

  function sweep() {
    if (closed || !store) return null;
    try {
      const r = store.sweepAndReplay(now());
      stats.swept += (r?.replayed || 0) + (r?.dropped || 0) + (r?.orphans || 0);
      return r;
    } catch (x) { err('sweep', x); return null; }
  }
  const sweepTimer = setInterval(() => { if (isOpen()) sweep(); }, SWEEP_MS);
  sweepTimer.unref?.();

  const unJoin = hub.onJoin(onJoin);
  const unTick = hub.onTick(onTick);
  const unExpr = typeof hub.onExpression === 'function' ? hub.onExpression(onExpression) : null;
  const unLeave = typeof hub.onLeave === 'function' ? hub.onLeave((c) => { if (c) forget(c); }) : null;

  const api = {
    get on() { return isOpen(); },
    get store() { return ensureStore(); },
    get refused() { return refused; },
    get profErrands() { return profErrands; },
    get epochMs() { return epochMs; },
    stats,
    isOpen,
    /** Tests: run the tick's checks now / sweep now / re-render every board now. */
    _tick: () => onTick(),
    _sweep: () => sweep(),
    _boards: () => syncBoards(true),
    _internals: { conns, dancers, spots, atSpot, onExpression },
    close() {
      if (closed) return;
      closed = true;
      clearInterval(sweepTimer);
      try { unJoin?.(); } catch { /* hub gone */ }
      try { unTick?.(); } catch { /* hub gone */ }
      try { unExpr?.(); } catch { /* hub gone */ }
      try { unLeave?.(); } catch { /* hub gone */ }
      try { unhookEcon?.(); } catch { /* economy gone */ }
      unhookEcon = null; hookedEcon = null;
      for (const e of conns.values()) { unwrap(e); send(e.conn, cfgFrame(false)); }
      conns.clear();
      dancers.clear();
      rates.clear();
      danceRates.clear();
      if (hub.quadfun === api) hub.quadfun = null;
    },
  };
  hub.quadfun = api;
  lastOpen = isOpen();
  lastCfgAt = now();
  for (const c of [...(hub.conns?.values?.() || [])]) onJoin(c);
  return api;
}
