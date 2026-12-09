// Santa's sleigh and the daily gift (docs/designs/santa-sleigh.md sections 5 to 8). Off unless SEASON_SANTA=1; the
// client needs VITE_SEASON_SANTA=1 too.
//
// The server never sends where Santa is: shared/season.js gives his place from the server's clock, and the client is
// told that clock (season_cfg.now). What the server decides: when a player's gift of the day leaves the sleigh, whether
// the player is close enough to catch it, and what comes out when it is opened.
//
// Frames (each at most SEASON_MAX_FRAME bytes; only to and from a connection that has said season_hello):
//   client -> server  {t:'season_hello'}  {t:'season_catch', req}  {t:'season_open', req}
//   server -> client  season_cfg {phase, now, ends}
//                     season_state {who, day, box, held, bells, last}
//                     season_result {req, ok, code?, got?, bells?}
//
// Who the player is: read from the connection at every frame and every tick (conn.account.pid, else a visitor). What
// the module remembers per connection (`told`, a visitor's box, the settle time, "has today's row") is dropped the
// moment that identity is seen to differ. A signed-in account's gifts live in the store (store.js); a visitor's box
// lives only in the connection's entry and is never written anywhere.
import { randomInt } from 'node:crypto';
import { MAX_FRAME_BYTES } from '../../shared/protocol.js';
import {
  DROP_POINTS, DROP_SETTLE_MS, GIFT_CATCH_R, SEASON_END_MS, SEASON_MAX_FRAME, SEASON_REQ_RE,
  dropPointFor, giftAt, outcomeById, rollGift, santaPhase, seasonDayKey, seasonPhase, validSeasonFrame,
} from '../../shared/season.js';
import { bool } from '../core/config.js';
import { Bucket } from '../core/ratelimit.js';
import { SeasonSchemaError, openSeasonStore } from './store.js';

const WS_OPEN = 1;
const SEASON_RE = /"t"\s*:\s*"season_/;
const FRAME_RATE = 2;   // season frames per second per connection
const FRAME_BURST = 4;
const TICK_EVERY_MS = 1000;
const SWEEP_EVERY_MS = 60_000;
/** No gift leaves the sleigh this close to the end of a Reno day: a box always has at least this long on the ground. */
export const NO_DROP_BEFORE_DAY_END_MS = 30 * 60_000;

export function isSantaEnabled(env = process.env) {
  return bool(env?.SEASON_SANTA, false);
}

const unusable = (c) => !c || c.closing || c.closed || c.ws?.readyState !== WS_OPEN;
const pidOf = (c) => (typeof c?.account?.pid === 'string' && c.account.pid ? c.account.pid : null);
const reqOf = (msg) => (typeof msg?.req === 'string' && SEASON_REQ_RE.test(msg.req) ? msg.req : null);
/** How far forward along the loop `to` is from `from`, as a loop fraction in [0, 1). */
const ahead = (from, to) => (((to - from) % 1) + 1) % 1;
/**
 * More time than this between two ticks (the server stood still that long, or its clock jumped), or a clock that went
 * back, counts as no pass; the next loop serves the point. A shorter stall still drops, late: the box then leaves
 * from where the sleigh is by now. Measured on the clock, not on the loop: a stall of one whole loop and a few
 * seconds must not look like a few seconds.
 */
const MAX_PASS_MS = 60_000;

/**
 * attachSeason(hub, env, { now, rng, store, chatStore }) -> api | null (switch off, or the store refused).
 * `now` is the wall clock in ms (Santa's place and the Reno day come from it); tests pass their own.
 */
export function attachSeason(hub, env = process.env, opts = {}) {
  if (!opts.force && !isSantaEnabled(env)) return null;
  const now = opts.now || Date.now;
  const rng = opts.rng || ((n) => randomInt(0, n));
  const log = (ev, data) => { try { hub.log?.(ev, data); } catch { /* ignore */ } };

  let store;
  try {
    store = opts.store || openSeasonStore({ env, now });
  } catch (err) {
    if (err instanceof SeasonSchemaError) log('season_schema_refused', { found: err.found });
    else log('season_error', { where: 'open', err: String(err?.message || err).slice(0, 160) });
    return null;
  }

  const entries = new Map(); // conn.id -> entry
  let closed = false;
  let lastTickAt = -Infinity;
  let lastSweepAt = -Infinity;
  let lastPhase = null;
  let lastU = null; // the sleigh's loop fraction at the previous tick: a drop point between it and now was just passed
  const stats = { frames: 0, rejected: 0, rate: 0, drops: 0, visitorDrops: 0, caught: 0, opened: 0, paidWb: 0, tryLater: 0, swept: 0, errors: 0 };

  function send(conn, obj) {
    if (unusable(conn)) return false;
    try { return !!hub.send(conn, obj); } catch (err) {
      stats.errors++;
      log('season_error', { where: 'send', t: obj?.t, err: String(err?.message || err).slice(0, 160) });
      return false;
    }
  }

  // ---- the account store (is this account still there?) ----
  function accountLive() {
    const cs = opts.chatStore || hub.chat?._internals?.store;
    return typeof cs?.accountStatus === 'function' ? (pid) => cs.accountStatus(pid) === 'live' : null;
  }

  function sweep(t) {
    lastSweepAt = t;
    try {
      const r = store.sweep(t, { accountLive: accountLive() });
      const n = r.ground + r.held + r.all + r.accounts;
      if (n) { stats.swept += n; log('season_sweep', { ground: r.ground, held: r.held, all: r.all, accounts: r.accounts }); }
      if (r.accountsError && r.accountsError !== sweep.lastError) log('season_sweep_accounts_skipped', { why: r.accountsError });
      sweep.lastError = r.accountsError;
    } catch (err) {
      stats.errors++;
      log('season_error', { where: 'sweep', err: String(err?.message || err).slice(0, 160) });
    }
  }

  // ---- what a connection is told ----
  const cfgMsg = (t) => ({ t: 'season_cfg', phase: seasonPhase(t), now: t, ends: SEASON_END_MS });

  function stateMsg(e, pid, t) {
    if (pid) return { t: 'season_state', who: 'account', ...store.stateOf(pid, t) };
    const day = seasonDayKey(t);
    const vb = e.vbox && e.vbox.day === day ? { point: e.vbox.point, at: e.vbox.at } : null;
    return { t: 'season_state', who: 'visitor', day, box: vb, held: 0, bells: 0, last: null };
  }

  /** Tell this connection its state now, for the identity it has now. Never throws. */
  function tell(e, t) {
    if (!e.hello || unusable(e.conn)) return;
    const pid = pidOf(e.conn);
    noteIdentity(e, pid);
    if (seasonPhase(t) === 'over') return; // nothing is shown and nothing is read once the season is over
    try { send(e.conn, stateMsg(e, pid, t)); } catch (err) {
      stats.errors++;
      log('season_error', { where: 'state', err: String(err?.message || err).slice(0, 160) });
    }
  }

  /** Every connection signed in to this account right now is told its state. */
  function tellAccount(pid, t) {
    for (const e of entries.values()) if (e.hello && pidOf(e.conn) === pid) tell(e, t);
  }

  /**
   * The identity this entry's remembered things belong to. When the connection's identity is another one, everything
   * remembered is dropped: a visitor's box, the settle time and the cached answer about today's row. (`vdone` stays:
   * a connection is shown one visitor's box, ever, also when it signs in and out again.)
   */
  function noteIdentity(e, pid) {
    if (e.told === pid) return false;
    e.told = pid;
    e.vbox = null;
    e.readyAt = null;
    e.today = null;
    return true;
  }

  // ---- frames ----
  function reply(conn, req, r) {
    if (!r.ok) stats.rejected++;
    send(conn, { t: 'season_result', req, ...r });
  }
  const fail = (code) => ({ ok: false, code });

  function onCatch(e, conn, t) {
    if (seasonPhase(t) !== 'fly') return fail('over');
    const pid = pidOf(conn);
    noteIdentity(e, pid);
    const day = seasonDayKey(t);
    let box = null;
    if (pid) {
      const row = store.today(pid, t);
      if (row && row.caught_at == null) box = { point: Number(row.point), at: Number(row.dropped_at) };
    } else if (e.vbox && e.vbox.day === day) {
      box = e.vbox;
    }
    if (!box) return fail('no_box');
    const p = conn.ready ? conn.pos : null;
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.z)) return fail('too_far');
    const g = giftAt(DROP_POINTS[box.point], box.at, t);
    if (Math.hypot(p.x - g.x, p.z - g.z) > GIFT_CATCH_R) return fail('too_far');
    if (!pid) {
      // a visitor reached the box: it goes away, nothing is kept
      e.vbox = null;
      return fail('visitor');
    }
    if (!store.catchBox(pid, t)) return fail('no_box');
    stats.caught++;
    e.today = { pid, day, has: true };
    return { ok: true };
  }

  /**
   * Open one held gift of the account: the oldest that can be opened now. A Wolf Bucks gift ECON cannot pay right now
   * is passed over (it keeps its contents) so it never blocks the gifts behind it.
   */
  function onOpen(conn, t) {
    if (seasonPhase(t) === 'over') return fail('over');
    const pid = pidOf(conn);
    if (!pid) return fail('visitor');
    const gifts = store.heldList(pid, t);
    if (!gifts.length) return fail('no_gift');
    let unpaid = false;
    for (const g of gifts) {
      let id = g.outcome;
      if (!id) {
        // the contents are drawn once, written, and never drawn again; Wolf Bucks only while ECON can pay them
        const canPay = typeof hub.econ?.seasonGift === 'function';
        id = store.fixOutcome(pid, g.day, rollGift(rng, { wb: canPay }).id);
        if (!id) continue;
      }
      let o = outcomeById(id);
      if (!o) continue;
      if (o.kind === 'wb') {
        let r = null;
        try { r = hub.econ?.seasonGift?.(conn, pid, o.n, `santa ${g.day}`) ?? null; } catch (err) {
          stats.errors++;
          log('season_error', { where: 'econ', err: String(err?.message || err).slice(0, 160) });
        }
        if (!r || r.ok !== true) { unpaid = true; stats.tryLater++; continue; }
        // ECON's ledger is the record of what was paid for this day; the player is told that amount
        if (r.granted) stats.paidWb += Number(r.silver) || 0;
        const paid = outcomeById(`wb${Number(r.silver)}`);
        if (paid && paid.kind === 'wb') o = paid;
      }
      if (store.markOpened(pid, g.day, t)) stats.opened++;
      return { ok: true, got: o.id, bells: store.bells(pid, t) };
    }
    return fail(unpaid ? 'try_later' : 'no_gift');
  }

  function handleRaw(conn, data, isBinary) {
    if (closed || isBinary || conn.closing || conn.closed || conn.phase !== 'live') return false;
    const len = data.length ?? data.byteLength ?? 0;
    if (len > MAX_FRAME_BYTES) return false;
    const str = data.toString('utf8');
    if (!SEASON_RE.test(str)) return false;
    let msg = null;
    try { msg = JSON.parse(str); } catch { msg = null; }
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.t !== 'string' || !msg.t.startsWith('season_')) return false;

    const e = entryOf(conn);
    const wall = now();
    const mono = hub.now();
    const okConn = conn.buckets?.['*'] ? conn.buckets['*'].take(mono) : true;
    conn.lastMsgAt = mono;
    conn.bytesIn = (conn.bytesIn || 0) + len;
    if (hub.stats) { hub.stats.msgsIn++; hub.stats.bytesIn += len; }
    stats.frames++;
    if (!okConn || !e.bucket.take(mono)) {
      stats.rate++;
      if (msg.t !== 'season_hello') reply(conn, reqOf(msg), fail('rate'));
      return true;
    }
    const v = len <= SEASON_MAX_FRAME ? validSeasonFrame(msg) : null;
    if (!v) { reply(conn, reqOf(msg), fail('bad_args')); return true; }
    try {
      if (v.t === 'season_hello') {
        e.hello = true;
        send(conn, cfgMsg(wall));
        tell(e, wall);
        return true;
      }
      if (!e.hello) { reply(conn, v.req, fail('bad_args')); return true; }
      const r = v.t === 'season_catch' ? onCatch(e, conn, wall) : onOpen(conn, wall);
      reply(conn, v.req, r);
      // the state after any answer is the truth the client draws from; an account's other tabs hear it too
      const pid = pidOf(conn);
      if (pid && r.ok) tellAccount(pid, wall); else tell(e, wall);
    } catch (err) {
      stats.errors++;
      log('season_error', { where: msg.t, err: String(err?.message || err).slice(0, 160) });
      reply(conn, reqOf(msg), fail('try_later'));
    }
    return true;
  }

  // ---- connections ----
  function entryOf(conn) {
    let e = entries.get(conn.id);
    if (!e || e.conn !== conn) {
      e = {
        conn, wrapped: false, orig: null, wrapper: null, onClose: null,
        hello: false, told: undefined, readyAt: null, vbox: null, vdone: false, today: null,
        bucket: new Bucket(FRAME_RATE, FRAME_BURST, hub.now()),
      };
      entries.set(conn.id, e);
    }
    return e;
  }

  function onJoin(conn) {
    if (closed || !conn) return;
    const e = entryOf(conn);
    if (e.wrapped) return;
    try {
      const orig = conn.onMsg;
      if (!orig || !conn.ws) return;
      e.wrapped = true;
      if (typeof conn.ws.once === 'function') {
        const onClose = () => { if (entries.get(conn.id) === e) entries.delete(conn.id); };
        e.onClose = onClose;
        conn.ws.once('close', onClose);
      }
      // once closed this is a pure pass-through, even if another module wrapped it since
      const wrapper = (data, isBinary) => {
        if (!closed && handleRaw(conn, data, isBinary)) return;
        orig(data, isBinary);
      };
      e.orig = orig;
      e.wrapper = wrapper;
      conn.ws.off('message', orig);
      conn.onMsg = wrapper;
      conn.ws.on('message', wrapper);
    } catch (err) {
      stats.errors++;
      log('season_error', { where: 'join', err: String(err?.message || err).slice(0, 160) });
    }
  }

  function unwrapAll() {
    for (const e of entries.values()) {
      const { conn, orig, wrapper, onClose } = e;
      if (onClose) { try { conn.ws?.off?.('close', onClose); } catch { /* ignore */ } e.onClose = null; }
      if (!wrapper || conn.onMsg !== wrapper || !conn.ws) continue;
      try { conn.ws.off('message', wrapper); conn.ws.on('message', orig); conn.onMsg = orig; } catch { /* a pass-through once closed */ }
      e.wrapper = null;
    }
  }

  // ---- the once-a-second pass: phase changes, identity changes, day changes, drops ----
  function onTick() {
    if (closed) return;
    const t = now();
    if (t - lastTickAt < TICK_EVERY_MS && t >= lastTickAt) return;
    const sinceTick = t - lastTickAt;
    lastTickAt = t;
    if (t - lastSweepAt >= SWEEP_EVERY_MS || t < lastSweepAt) sweep(t);
    const phase = seasonPhase(t);
    const phaseChanged = lastPhase !== null && phase !== lastPhase;
    lastPhase = phase;
    const day = seasonDayKey(t);
    // no drop when the box would have less than half an hour before its Reno day ends
    const dropping = phase === 'fly' && seasonDayKey(t + NO_DROP_BEFORE_DAY_END_MS) === day;
    const u = santaPhase(t);
    // The sleigh has passed a drop point when the point lies on the stretch flown since the previous tick. (A test of
    // "near the point right now" could miss a point between two ticks on every loop.)
    const flown = lastU == null ? 0 : ahead(lastU, u);
    const from = lastU;
    lastU = u;
    const steady = sinceTick > 0 && sinceTick <= MAX_PASS_MS;
    const passed = (pu) => from != null && steady && flown > 0 && ahead(from, pu) <= flown && ahead(from, pu) > 0;
    for (const e of entries.values()) {
      const conn = e.conn;
      if (!e.hello || unusable(conn) || conn.phase !== 'live') continue;
      try {
        if (phaseChanged) send(conn, cfgMsg(t));
        const pid = pidOf(conn);
        let changed = noteIdentity(e, pid) || phaseChanged;
        // the Reno day changed under a box on the ground: it is gone, and the connection hears it
        if (e.vbox && e.vbox.day !== day) { e.vbox = null; changed = true; }
        if (e.today && e.today.day !== day) { e.today = null; changed = true; }
        if (changed) tell(e, t);
        if (!dropping || !conn.ready) continue;
        if (e.readyAt == null || t < e.readyAt) e.readyAt = t; // a clock set back starts the wait again
        if (t - e.readyAt < DROP_SETTLE_MS) continue;
        if (pid) {
          if (!e.today || e.today.pid !== pid) e.today = { pid, day, has: !!store.today(pid, t) };
          if (e.today.has) continue;
          const point = dropPointFor(pid, day);
          if (!passed(point.u)) continue;
          const wrote = store.drop(pid, point.id, t);
          e.today.has = true;
          if (wrote) { stats.drops++; tellAccount(pid, t); }
        } else {
          if (e.vdone) continue; // one box per connection, ever
          const point = dropPointFor(`visitor|${conn.id}`, day);
          if (!passed(point.u)) continue;
          e.vbox = { day, point: point.id, at: t };
          e.vdone = true;
          stats.visitorDrops++;
          tell(e, t);
        }
      } catch (err) {
        stats.errors++;
        log('season_error', { where: 'tick', err: String(err?.message || err).slice(0, 160) });
      }
    }
  }

  sweep(now());
  const unJoin = hub.onJoin(onJoin);
  const unTick = hub.onTick(onTick);
  for (const c of [...hub.conns.values()]) onJoin(c);
  log('season_on', { phase: seasonPhase(now()), rows: store.count() });

  const api = {
    stats,
    store,
    /** Tests: one pass of the once-a-second step, now. */
    _tick() { lastTickAt = -Infinity; onTick(); },
    close() {
      if (closed) return;
      closed = true;
      unJoin();
      unTick();
      unwrapAll();
      entries.clear();
      if (!opts.store) { try { store.close({ accountLive: accountLive() }); } catch { /* ignore */ } }
      if (hub.season === api) hub.season = null;
    },
  };
  hub.season = api;
  return api;
}
