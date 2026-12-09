// Giant Snow Golem world event (docs/designs/snow-golem.md), behind SNOW_GOLEM=1 (with snowball fights, SNOW_ENABLED=1,
// and YEAR attached; rewards also need an unheld economy). The server is the authority for the schedule, every hit,
// the shared HP, the shockwaves and every reward.
//
//   Client -> server:  golem_hello {}                       ask for golem_cfg and golem_state
//                      golem_hit   {s, p: [x, y, z], f?}    the snowball of throw `s` hit the Golem at p (flight f s)
//   Server -> client:  golem_cfg {on, v, spot, schedule}    golem_state {phase, ...}    golem_hit_ack {...}
//                      golem_wave {...}    golem_defeat {...} (per viewer block-list filtered)    golem_reward {...}
//                      campus chat lines { t: 'sys', text } (the Top 3 line per viewer block-list filtered)
//
// Frames are taken off the socket before the hub sees them (the conn.onMsg wrapper, as server/pets does): no golem_*
// frame ever reaches the hub. A hit uses up a real snowball throw (server/snow consumeThrowForGolem) and is checked
// against the server's own parabola. Logs carry holder ids, event ids and numbers only.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bool } from '../core/config.js';
import { Bucket } from '../core/ratelimit.js';
import { SNOW_LIMITS, hitClaimLateS, minDistToSnowArc } from '../snow/protocol.js';
import {
  GOLEM_CRIT_DAMAGE, GOLEM_CRIT_DY, GOLEM_DEFEAT_HOLD_MS, GOLEM_DURATION_MS, GOLEM_ESCAPE_HOLD_MS, GOLEM_HIT_DAMAGE,
  GOLEM_HIT_MAX_DY, GOLEM_HIT_MIN_DY, GOLEM_HIT_RADIUS, GOLEM_LATE_START_MS, GOLEM_MAX_FRAME, GOLEM_MAX_PLAYER_RANGE,
  GOLEM_MAX_RANGE, GOLEM_MAX_SCALED_PLAYERS, GOLEM_MIN_DAMAGE, GOLEM_MSG, GOLEM_PROTOCOL_V, GOLEM_SCALE_MIN_HP_SHARE,
  GOLEM_SCHEDULE_HOURS, GOLEM_WARN_MS, GOLEM_WAVE_FIRST_MS, GOLEM_WAVE_GAP_MS, GOLEM_WAVE_PUSH_SPEED, GOLEM_WAVE_RADIUS,
  GOLEM_WAVE_SLOW_FACTOR, GOLEM_WAVE_SLOW_MS, GOLEM_WAVE_TELEGRAPH_MS, computeGolemMaxHp, golemClosestApproach,
  golemDayKey, nextScheduledSlot, resolveGolemSpot, validGolemHit,
} from '../../shared/golem.js';
import { GolemSchemaError, defaultGolemRng, openGolemStore } from './store.js';

export const CFG_CHECK_MS = 5000;        // open/closed is re-read and re-told at least this often
export const SPAWN_POLL_MS = 1000;       // golem_meta('spawn_req') is read this often
export const SPAWN_REQ_TTL_MS = 60_000;  // an operator's request older than this is dropped, never run
export const SCHEDULE_CHECK_MS = 1000;
export const PAY_SWEEP_MS = 5000;        // unpaid damage rows (a crash, a held economy) are retried this often
export const STATE_MIN_GAP_MS = 250;     // golem_state at most 4 times a second during a fight
export const STATE_HEARTBEAT_MS = 5000;
export const PAY_MAX_TRIES = 5;          // a holder's payout that throws this often is left for an operator
export const GOLEM_RATE = Object.freeze({ perS: 3, burst: 5 });
export const MASKED_NAME = 'A hidden player';

export const GOLEM_CHAT = Object.freeze({
  warn: (inText) => `A Giant Snow Golem will land on The Quad in ${inText}! Gather snowballs!`,
  landed: 'The Giant Snow Golem has landed on The Quad! Throw snowballs to defeat it!',
  fallen: (top) => `The Giant Snow Golem has fallen! Top damage: ${top.map((e) => `${e.rank}. ${e.name} (${e.damage})`).join(', ')}.`,
  fallenNoTop: 'The Giant Snow Golem has fallen!',
  escaped: 'The Giant Snow Golem melted back into the sierra wind before it could be defeated.',
});
const REMINDERS_MS = Object.freeze([300_000, 60_000]);

const HERE = path.dirname(fileURLToPath(import.meta.url));
const T_RE = /"t"\s*:\s*"golem_/;

export function isGolemEnabled(env = process.env) {
  return bool(env?.SNOW_GOLEM, false);
}

/** "10 minutes", "5 minutes", "1 minute", "45 seconds", "1 second". */
export function inText(ms) {
  const s = Math.max(1, Math.round(Math.max(0, Number(ms) || 0) / 1000));
  if (s >= 60 && s % 60 === 0) { const m = s / 60; return `${m} minute${m === 1 ? '' : 's'}`; }
  if (s >= 90) { const m = Math.round(s / 60); return `${m} minutes`; }
  return `${s} second${s === 1 ? '' : 's'}`;
}

// ---- the map: the Golem's spot and the buildings around it ----
let worldCache = null;
/**
 * public/data/world.json (dist/data in a release), once per process. -> { world, heightAt: null } (world null when not
 * readable). The released map's spot already carries its terrain height (GOLEM_SPOT_FALLBACK.y = the terrain there).
 */
export function loadGolemWorld() {
  if (worldCache) return worldCache;
  let world = null;
  for (const dir of [path.resolve(HERE, '../../public/data'), path.resolve(HERE, '../../dist/data')]) {
    const f = path.join(dir, 'world.json');
    if (!existsSync(f)) continue;
    try { world = JSON.parse(readFileSync(f, 'utf8')); break; } catch { world = null; }
  }
  worldCache = { world, heightAt: null };
  return worldCache;
}

/** Building footprints within `radius` m of the spot: [{ fp, top, minX, maxX, minZ, maxZ }]. */
export function golemBuildingsNear(world, spot, radius = 100) {
  const out = [];
  for (const b of world?.buildings || []) {
    if (!Array.isArray(b?.fp) || b.fp.length < 3) continue;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of b.fp) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]); }
    if (maxX < spot.x - radius || minX > spot.x + radius || maxZ < spot.z - radius || minZ > spot.z + radius) continue;
    const top = Math.max(
      Number.isFinite(b.top) ? b.top : -Infinity,
      Number.isFinite(b.eave) ? b.eave : -Infinity,
      Number.isFinite(b.base) ? b.base + 4 : -Infinity,
    );
    out.push({ fp: b.fp, top: Number.isFinite(top) ? top : Infinity, minX, maxX, minZ, maxZ });
  }
  return out;
}

function pointInPoly(fp, x, z) {
  let inside = false;
  for (let i = 0, j = fp.length - 1; i < fp.length; j = i++) {
    const [xi, zi] = fp[i], [xj, zj] = fp[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
function segX(ax, az, bx, bz, cx, cz, dx, dz) {
  const d1 = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
  const d2 = (bx - ax) * (dz - az) - (bz - az) * (dx - ax);
  const d3 = (dx - cx) * (az - cz) - (dz - cz) * (ax - cx);
  const d4 = (dx - cx) * (bz - cz) - (dz - cz) * (bx - cx);
  return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0));
}
/** True when the ground segment a -> b crosses (or starts or ends inside) a footprint taller than minTop. */
export function segmentBlocked(buildings, ax, az, bx, bz, minTop) {
  const lx = Math.min(ax, bx), hx = Math.max(ax, bx), lz = Math.min(az, bz), hz = Math.max(az, bz);
  for (const b of buildings) {
    if (!(b.top > minTop)) continue;
    if (b.maxX < lx || b.minX > hx || b.maxZ < lz || b.minZ > hz) continue;
    if (pointInPoly(b.fp, ax, az) || pointInPoly(b.fp, bx, bz)) return true;
    const fp = b.fp;
    for (let i = 0, j = fp.length - 1; i < fp.length; j = i++) {
      if (segX(ax, az, bx, bz, fp[j][0], fp[j][1], fp[i][0], fp[i][1])) return true;
    }
  }
  return false;
}

function isHidden(ent) {
  if (!ent) return true;
  if (ent.closing || ent.closed) return true;
  if (ent.phase !== 'live' || !ent.ready) return true;
  return !!(ent.hidden || ent.invisible || ent.meta?.hidden || ent.meta?.invisible);
}
function isRiding(actor) {
  if (!actor) return true;
  if (actor.meta?.broom) return true;
  if (actor.mode === 'bike' || actor.mode === 'horse' || actor.mode === 'broom') return true;
  const modeBits = (actor.entry?.state ?? 0) & 0x03;
  return modeBits === 2 || modeBits === 3;
}

/**
 * opts (tests): { force, now, golemRng, waveRng, spot, buildings, world, heightAt, chatStore }. With SNOW_GOLEM off
 * returns an inert handle and touches nothing. On, the Golem is open while snowball fights and YEAR are attached and
 * its schema opened; rewards are paid while the economy is attached, not held, and has the Golem's seams.
 */
export function attachGolem(hub, env = process.env, opts = {}) {
  if (!opts.force && !isGolemEnabled(env)) return { on: false, close() {} };

  const now = typeof opts.now === 'function' ? opts.now : (typeof hub.now === 'function' ? () => hub.now() : () => Date.now());
  const golemRng = typeof opts.golemRng === 'function' ? opts.golemRng : defaultGolemRng;
  const waveRng = typeof opts.waveRng === 'function' ? opts.waveRng : Math.random;
  const log = (ev, data) => { try { hub.log?.(ev, data); } catch { /* a log line never fails anything */ } };

  // where it stands, and what may block a throw
  let spot = opts.spot || null;
  let buildings = Array.isArray(opts.buildings) ? opts.buildings : null;
  if (!spot || !buildings) {
    const w = opts.world !== undefined ? { world: opts.world, heightAt: opts.heightAt } : loadGolemWorld();
    spot ||= resolveGolemSpot(w.world, w.heightAt);
    buildings ||= golemBuildingsNear(w.world, spot);
  }
  spot = Object.freeze({ x: spot.x, y: spot.y, z: spot.z, rotY: spot.rotY ?? 0 });

  const conns = new Map(); // conn.id -> { conn, asked, wrapped, orig, bucket }
  const stats = {
    frames: 0, hits: 0, crits: 0, refused: 0, refusedBy: {}, rate: 0, events: 0, defeats: 0, escapes: 0, aborts: 0,
    waves: 0, payouts: 0, payoutErrors: 0, spawnReqs: 0, errors: 0,
  };
  let closed = false;
  let store = null;
  let storeYear = null;
  let refused = false;
  let hookedEcon = null;
  let unhookEcon = null;
  let lastOpen = null;
  let lastCfgAt = -Infinity;
  let lastSpawnPollAt = -Infinity;
  let lastScheduleAt = -Infinity;
  let lastPayAt = -Infinity;
  let lastStateAt = -Infinity;
  let stateDirty = false;
  let ev = null; // the current event (warning, active, or the short defeated / escaped hold)
  const payFails = new Map(); // 'event|holder' -> failed tries

  const err = (where, e) => { stats.errors++; log('golem_err', { where, err: String(e?.message || e) }); };

  // ---- open or closed ----
  function ensureStore() {
    const ys = hub.year?.store;
    if (!ys?.db || typeof ys.tx !== 'function') return null;
    if (store && storeYear === ys) return store;
    if (refused) return null;
    try {
      const s = openGolemStore({ yearStore: ys, now, golemRng, log });
      // restart safety (spec 2.2): an event a crash left 'active' is aborted; rows of holders merged or deleted while
      // the Golem was not hooked are reconciled
      const n = s.abortActive(now());
      if (n) log('golem_abort_leftover', { rows: n });
      const rc = s.reconcile();
      if (rc.merged || rc.deleted) log('golem_reconcile', rc);
      store = s;
      storeYear = ys;
    } catch (e) {
      store = null;
      if (e instanceof GolemSchemaError) { refused = true; log('golem_off', { why: 'schema', err: e.message }); } else err('store', e);
    }
    return store;
  }

  const snowOk = () => typeof hub.snow?.consumeThrowForGolem === 'function';
  const econOk = () => {
    const e = hub.econ;
    return !!e && !hub.econHeld && !!e.store && typeof e.setGolemHooks === 'function' && typeof e.store.golemRewardInTx === 'function';
  };

  function ensureHooks() {
    const econ = hub.econ;
    if (hookedEcon === econ && unhookEcon) return true;
    if (unhookEcon) { try { unhookEcon(); } catch { /* the old economy is gone */ } }
    unhookEcon = null; hookedEcon = null;
    try {
      const d = econ.setGolemHooks(store.buildEconHooks({ onMerge: moveLiveDamage }));
      unhookEcon = typeof d === 'function' ? d : () => { try { econ.setGolemHooks(null); } catch { /* gone */ } };
      hookedEcon = econ;
    } catch (e) { err('hooks', e); return false; }
    // A newly attached (or recovered, after a hold) economy replayed its merges and forgets with no Golem hook on:
    // those holders' golem rows move to their account or go now, and live damage of a merged guest folds.
    try {
      const rc = store.reconcile();
      if (rc.merged || rc.deleted) log('golem_reconcile', { ...rc, at: 'hooks' });
    } catch (e) { err('reconcile', e); }
    try { foldMergedLiveDamage(); } catch (e) { err('fold', e); }
    return true;
  }

  /** The current event's damage of holders merged while the Golem was not hooked counts for their live account. */
  function foldMergedLiveDamage() {
    if (!ev || !store) return;
    for (const id of [...ev.damage.keys()]) {
      const live = store.resolveHolder(id);
      if (live && live.id !== id) moveLiveDamage(id, live.id);
    }
  }

  /** The Golem is open: snowball fights and YEAR are attached and our schema opened. */
  function isOpen() {
    if (closed || !snowOk() || !hub.year?.store?.db) return false;
    if (!ensureStore()) return false;
    if (econOk()) ensureHooks();
    return true;
  }

  // ---- sockets ----
  const usable = (c) => !!c && !c.closing && !c.closed && c.phase !== 'gone';
  const send = (conn, obj) => { try { return usable(conn) ? hub.send(conn, obj) : false; } catch { return false; } };
  const r2 = (v) => Math.round(v * 100) / 100;
  const cfgFrame = (on) => (on
    ? { t: GOLEM_MSG.cfg, on: true, v: GOLEM_PROTOCOL_V, spot: [r2(spot.x), r2(spot.y), r2(spot.z)], schedule: [...GOLEM_SCHEDULE_HOURS] }
    : { t: GOLEM_MSG.cfg, on: false, v: GOLEM_PROTOCOL_V });
  function holderOf(conn) {
    try {
      const y = hub.year?.holderIdOf?.(conn);
      if (y != null) return y;
      return econOk() ? hub.econ.holderFor?.(conn) ?? null : null;
    } catch { return null; }
  }
  const pidOf = (c) => (typeof c?.account?.pid === 'string' && c.account.pid) || c?.meta?.s2?.guestPid || null;

  function entryOf(conn) {
    let e = conns.get(conn.id);
    if (!e || e.conn !== conn) {
      e = { conn, asked: false, wrapped: null, orig: null, bucket: null };
      conns.set(conn.id, e);
    }
    return e;
  }

  const chatStore = () => opts.chatStore || hub.chat?._internals?.store || null;
  /** The viewer has blocked `pid` (chat's list, or a guest's own list). Unreadable: blocked. */
  function blocked(viewer, pid) {
    if (!pid) return false;
    try {
      const vPid = typeof viewer.account?.pid === 'string' ? viewer.account.pid : null;
      if (vPid) {
        if (vPid === pid) return false;
        const cs = chatStore();
        return cs?.q?.blockHas ? !!cs.q.blockHas.get(vPid, pid) : false;
      }
      const gb = viewer.meta?.s2?.guestBlocks;
      return !!(gb && typeof gb.has === 'function' && gb.has(pid));
    } catch { return true; }
  }

  /** A campus chat line to every live socket; `textFor(conn)` may tailor it per viewer. */
  function chatAll(textFor) {
    for (const c of [...(hub.conns?.values?.() || [])]) {
      if (!usable(c) || c.phase !== 'live') continue;
      const text = typeof textFor === 'function' ? textFor(c) : textFor;
      if (text) send(c, { t: 'sys', text });
    }
  }

  /** A golem_* frame to every socket that asked (sent golem_hello): only pages with the Golem on get them. */
  function sendAsked(objOrFn) {
    for (const e of conns.values()) {
      if (!e.asked || !usable(e.conn)) continue;
      const o = typeof objOrFn === 'function' ? objOrFn(e.conn) : objOrFn;
      if (o) send(e.conn, o);
    }
  }

  // ---- state ----
  const phase = () => (ev ? ev.phase : 'idle');

  function stateFrame(conn, t = now()) {
    if (!ev) return { t: GOLEM_MSG.state, phase: 'idle', now: t };
    const f = {
      t: GOLEM_MSG.state, phase: ev.phase, eventId: ev.eventId, now: t, landsAt: ev.landsAt,
      pos: [r2(spot.x), r2(spot.y), r2(spot.z)],
    };
    if (ev.phase !== 'warning') {
      const h = conn ? holderOf(conn) : null;
      Object.assign(f, {
        endsAt: ev.endsAt, hp: ev.hp, maxHp: ev.maxHp, players: ev.attackers.size,
        myDamage: h != null ? ev.damage.get(h) || 0 : 0, minDamage: GOLEM_MIN_DAMAGE,
      });
      if (ev.wave) f.wave = { waveId: ev.wave.waveId, phase: 'telegraph', at: ev.wave.at, impactAt: ev.wave.impactAt, radius: GOLEM_WAVE_RADIUS };
    }
    return f;
  }

  function pushStateAll(t = now()) {
    lastStateAt = t;
    stateDirty = false;
    sendAsked((c) => stateFrame(c, t));
  }

  function flushState(t) {
    if (stateDirty && t - lastStateAt >= STATE_MIN_GAP_MS) pushStateAll(t);
    else if (ev && t - lastStateAt >= STATE_HEARTBEAT_MS) pushStateAll(t);
  }

  // ---- the event ----
  function newEvent({ eventId, source, dayKey, landsAt, t }) {
    return {
      eventId, source, dayKey, phase: 'warning', createdAt: t, landsAt, endsAt: landsAt + GOLEM_DURATION_MS,
      hp: 0, maxHp: computeGolemMaxHp(1), peak: 1, attackers: new Set(), damage: new Map(), info: new Map(),
      reminders: new Set(), nextWaveAt: Infinity, wave: null, waveSeq: 0, holdUntil: 0, startedAt: null,
    };
  }

  function startWarning(spec, t) {
    ev = newEvent({ ...spec, t });
    stats.events++;
    const left = spec.landsAt - t;
    if (left > 0) {
      chatAll(GOLEM_CHAT.warn(inText(left)));
      for (const r of REMINDERS_MS) if (left <= r + 1000) ev.reminders.add(r); // no reminder at or after the first line
    }
    log('golem_warning', { eventId: ev.eventId, source: ev.source, landsAt: ev.landsAt });
    pushStateAll(t);
  }

  function land(t) {
    const e = ev;
    let ok = false;
    try {
      ok = store.insertEvent({ eventId: e.eventId, source: e.source, dayKey: e.dayKey, startedAt: t, maxHp: computeGolemMaxHp(1), peakPlayers: 1 });
    } catch (x) { err('land', x); ok = false; }
    if (!ok) {
      log('golem_land_refused', { eventId: e.eventId });
      ev = null;
      pushStateAll(t);
      return false;
    }
    e.phase = 'active';
    e.startedAt = t;
    e.landsAt = t;
    e.endsAt = t + GOLEM_DURATION_MS;
    e.maxHp = computeGolemMaxHp(1);
    e.hp = e.maxHp;
    e.nextWaveAt = t + GOLEM_WAVE_FIRST_MS;
    chatAll(GOLEM_CHAT.landed);
    log('golem_landed', { eventId: e.eventId, source: e.source });
    pushStateAll(t);
    return true;
  }

  function ranking() {
    return [...ev.damage.entries()]
      .map(([holder, damage], i) => ({ holder, damage, i }))
      .sort((a, b) => b.damage - a.damage || a.i - b.i);
  }

  function endRow(outcome, t) {
    const rank = ranking();
    return {
      outcome, endedAt: t, maxHp: ev.maxHp, peakPlayers: Math.max(1, ev.peak), participants: rank.length,
      qualifiers: rank.filter((r) => r.damage >= GOLEM_MIN_DAMAGE).length,
      totalDamage: rank.reduce((s, r) => s + r.damage, 0),
      top3: rank.slice(0, 3).map((r, k) => ({ rank: k + 1, holder: r.holder, damage: r.damage })),
      damage: outcome === 'defeated' ? rank.map((r) => ({ holder: r.holder, damage: r.damage })) : [],
    };
  }

  function defeat(t) {
    const e = ev;
    const row = endRow('defeated', t);
    let written = false;
    try { written = store.finishEvent(e.eventId, row); } catch (x) { err('defeat', x); }
    e.phase = 'defeated';
    e.wave = null;
    e.holdUntil = t + GOLEM_DEFEAT_HOLD_MS;
    stats.defeats++;
    log('golem_defeated', { eventId: e.eventId, participants: row.participants, qualifiers: row.qualifiers, totalDamage: row.totalDamage, maxHp: e.maxHp, written });
    const top = row.top3.map((r) => ({ ...r, name: e.info.get(r.holder)?.name || 'A student', pid: e.info.get(r.holder)?.pid || null }));
    const topFor = (viewer) => top.map((r) => ({ rank: r.rank, name: blocked(viewer, r.pid) ? MASKED_NAME : r.name, damage: r.damage }));
    const durationMs = Math.max(0, t - (e.startedAt ?? t));
    sendAsked((c) => ({ t: GOLEM_MSG.defeat, eventId: e.eventId, participants: row.participants, totalDamage: row.totalDamage, top3: topFor(c), durationMs }));
    chatAll((c) => (top.length ? GOLEM_CHAT.fallen(topFor(c)) : GOLEM_CHAT.fallenNoTop));
    pushStateAll(t);
    if (written) payEvent(e.eventId);
  }

  function escape(t) {
    const e = ev;
    try { store.finishEvent(e.eventId, endRow('escaped', t)); } catch (x) { err('escape', x); }
    e.phase = 'escaped';
    e.wave = null;
    e.holdUntil = t + GOLEM_ESCAPE_HOLD_MS;
    stats.escapes++;
    log('golem_escaped', { eventId: e.eventId, hp: e.hp, maxHp: e.maxHp });
    chatAll(GOLEM_CHAT.escaped);
    pushStateAll(t);
  }

  /** The current warning is dropped / the active event is aborted (an operator's --force, or close()). */
  function abortCurrent(t, why) {
    if (!ev) return;
    if (ev.phase === 'active') {
      try { store.finishEvent(ev.eventId, endRow('aborted', t)); } catch (x) { err('abort', x); }
      stats.aborts++;
    }
    log('golem_aborted', { eventId: ev.eventId, phase: ev.phase, why });
    ev = null;
  }

  // ---- shockwaves ----
  function telegraph(t) {
    const e = ev;
    e.waveSeq++;
    e.wave = { waveId: e.waveSeq, at: t, impactAt: t + GOLEM_WAVE_TELEGRAPH_MS };
    stats.waves++;
    sendAsked({ t: GOLEM_MSG.wave, eventId: e.eventId, waveId: e.wave.waveId, phase: 'telegraph', at: t, impactAt: e.wave.impactAt, radius: GOLEM_WAVE_RADIUS });
    return e.wave.waveId;
  }

  function impact(t) {
    const e = ev;
    const w = e.wave;
    e.wave = null;
    sendAsked({
      t: GOLEM_MSG.wave, eventId: e.eventId, waveId: w.waveId, phase: 'impact', at: t, radius: GOLEM_WAVE_RADIUS,
      slowMs: GOLEM_WAVE_SLOW_MS, slowFactor: GOLEM_WAVE_SLOW_FACTOR, pushSpeed: GOLEM_WAVE_PUSH_SPEED,
    });
    const [lo, hi] = GOLEM_WAVE_GAP_MS;
    let r = Number(waveRng());
    if (!Number.isFinite(r) || r < 0 || r >= 1) r = 0.5;
    e.nextWaveAt = t + lo + Math.floor(r * (hi - lo + 1));
  }

  // ---- the tick ----
  function stepEvent(t) {
    if (!ev) return;
    const e = ev;
    if (e.phase === 'warning') {
      for (const r of REMINDERS_MS) {
        if (!e.reminders.has(r) && e.landsAt - t <= r) {
          e.reminders.add(r);
          if (e.landsAt - t > 0) chatAll(GOLEM_CHAT.warn(inText(r)));
        }
      }
      if (t >= e.landsAt) land(t);
      return;
    }
    if (e.phase === 'active') {
      if (t >= e.endsAt && e.hp > 0) { escape(t); return; }
      if (e.wave && t >= e.wave.impactAt) impact(t);
      else if (!e.wave && t >= e.nextWaveAt) telegraph(t);
      return;
    }
    if (t >= e.holdUntil) {
      ev = null;
      pushStateAll(t);
    }
  }

  function checkSchedule(t) {
    if (ev) return;
    let slot = nextScheduledSlot(t, { graceMs: GOLEM_LATE_START_MS });
    if (store.hasEvent(slot.eventId)) slot = nextScheduledSlot(slot.landsAt);
    if (!slot || store.hasEvent(slot.eventId) || t < slot.warnAt) return;
    if (t >= slot.landsAt + GOLEM_LATE_START_MS) return;
    startWarning({ eventId: slot.eventId, source: 'schedule', dayKey: slot.dayKey, landsAt: Math.max(slot.landsAt, t) }, t);
    if (t >= slot.landsAt) land(t);
  }

  function pollSpawnReq(t) {
    let req;
    try { req = store.metaJson('spawn_req'); } catch (x) { err('spawn_req', x); return; }
    if (!req || typeof req !== 'object' || typeof req.id !== 'string' || !req.id) return;
    if (store.meta('last_spawn_req_id') === req.id) return;
    store.setMeta('last_spawn_req_id', req.id);
    stats.spawnReqs++;
    const at = Number(req.requestedAt);
    let r;
    if (!Number.isFinite(at) || t - at > SPAWN_REQ_TTL_MS || at - t > SPAWN_REQ_TTL_MS) r = { ok: false, code: 'expired' };
    else r = spawnNow({ warnSec: req.warnSec, force: req.force === true, by: typeof req.by === 'string' ? req.by.slice(0, 40) : 'admin', requestedAt: at });
    store.setMeta('last_spawn_req_result', JSON.stringify({ id: req.id, at: t, ok: !!r.ok, code: r.code ?? null, eventId: r.eventId ?? null }));
    log('golem_spawn_req', { id: req.id, ok: !!r.ok, code: r.code ?? null, eventId: r.eventId ?? null });
  }

  /**
   * Start an operator's event now: a warning of warnSec seconds (0: it lands at once). Busy (a warning or a fight on)
   * is refused unless `force` (the current one is dropped or aborted first). -> { ok, eventId, landsAt } | { ok: false, code }
   */
  function spawnNow({ warnSec = 0, force = false, by = 'admin', requestedAt = null } = {}) {
    if (!isOpen()) return { ok: false, code: 'golem_off' };
    const w = Number(warnSec);
    if (!Number.isInteger(w) || w < 0 || w > 3600) return { ok: false, code: 'bad_args' };
    const t = now();
    if (ev && (ev.phase === 'warning' || ev.phase === 'active')) {
      if (!force) return { ok: false, code: 'busy', eventId: ev.eventId };
      abortCurrent(t, 'force');
    } else if (ev) {
      ev = null; // the short defeated / escaped hold
    }
    const seq = Number(store.meta('admin_seq') || 0) + 1;
    store.setMeta('admin_seq', String(seq));
    const stamp = Math.floor(Number.isFinite(Number(requestedAt)) ? Number(requestedAt) : t);
    const eventId = `admin-${stamp}-${seq}`;
    if (store.hasEvent(eventId)) return { ok: false, code: 'exists' };
    const landsAt = t + w * 1000;
    startWarning({ eventId, source: 'admin', dayKey: golemDayKey(landsAt), landsAt }, t);
    log('golem_spawn', { eventId, warnSec: w, force: !!force, by: String(by).slice(0, 40) });
    if (w === 0 && !land(t)) return { ok: false, code: 'land_refused' };
    return { ok: true, eventId, landsAt };
  }

  // ---- hits ----
  function moveLiveDamage(guestId, accountId) {
    if (!ev || !ev.damage.has(guestId)) return;
    ev.damage.set(accountId, (ev.damage.get(accountId) || 0) + ev.damage.get(guestId));
    ev.damage.delete(guestId);
    if (ev.attackers.delete(guestId)) ev.attackers.add(accountId);
    if (!ev.info.has(accountId) && ev.info.has(guestId)) ev.info.set(accountId, ev.info.get(guestId));
    ev.info.delete(guestId);
  }

  function onHit(conn, msg, t, prevAt) {
    const s = Number.isInteger(msg?.s) ? msg.s : null;
    const ack = (o) => send(conn, { t: GOLEM_MSG.hitAck, eventId: ev?.eventId ?? null, s, ...o });
    const no = (code) => {
      stats.refused++;
      stats.refusedBy[code] = (stats.refusedBy[code] || 0) + 1;
      ack({ ok: false, code });
      return false;
    };
    const v = validGolemHit(msg);
    if (!v) return no('bad_args');
    if (!ev || ev.phase !== 'active' || ev.hp <= 0) return no('not_active');
    if (isHidden(conn)) return no('not_ready');
    if (isRiding(conn)) return no('riding');
    if (!Number.isFinite(prevAt) || t - prevAt > SNOW_LIMITS.targetStaleMs) return no('stale');
    const holder = holderOf(conn);
    if (holder == null) return no('no_holder');
    const out = {};
    const th = hub.snow.consumeThrowForGolem(conn.id, v.s, t, out);
    if (!th) return no(out.code || 'no_throw');
    const dtS = (t - th.t0) / 1000;
    if (dtS < SNOW_LIMITS.minFlightS || dtS > SNOW_LIMITS.maxFlightS) return no('flight');
    if (Math.hypot(th.o[0] - spot.x, th.o[2] - spot.z) > GOLEM_MAX_RANGE) return no('range');
    const pos = conn.pos;
    if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.z) || Math.hypot(pos.x - spot.x, pos.z - spot.z) > GOLEM_MAX_PLAYER_RANGE) return no('range');
    // the server's own parabola: its closest pass by the Golem's axis inside the claim's time window
    const check = (flownS) => {
      const tLo = Math.max(0.02, flownS - SNOW_LIMITS.lagCompEarlyS);
      const tHi = Math.min(SNOW_LIMITS.maxFlightS, flownS + SNOW_LIMITS.lagCompLateS);
      const ca = golemClosestApproach(th.o, th.v, spot, tLo, tHi, SNOW_LIMITS.gravity);
      if (!(ca.dist <= GOLEM_HIT_RADIUS) || ca.y < spot.y + GOLEM_HIT_MIN_DY || ca.y > spot.y + GOLEM_HIT_MAX_DY) return { code: 'miss' };
      if (minDistToSnowArc(th.o, th.v, v.p, tLo, tHi, SNOW_LIMITS.gravity) > SNOW_LIMITS.trajTol) return { code: 'traj' };
      return { ca };
    };
    let r = check(dtS);
    if (!r.ca) {
      const lateS = hitClaimLateS(v.f, dtS);
      if (lateS !== null) { const r2c = check(dtS - lateS); if (r2c.ca) r = r2c; }
    }
    if (!r.ca) return no(r.code);
    if (segmentBlocked(buildings, th.o[0], th.o[2], r.ca.x, r.ca.z, Math.max(th.o[1], r.ca.y) - 0.5)) return no('blocked');
    const crit = r.ca.y >= spot.y + GOLEM_CRIT_DY; // from the server's arc only, never the claimed point
    const dmg = crit ? GOLEM_CRIT_DAMAGE : GOLEM_HIT_DAMAGE;

    const e = ev;
    if (!e.attackers.has(holder)) {
      e.attackers.add(holder);
      // anti-AFK scaling: only holders with an accepted hit count, while the Golem is above 20 % and up to 50 of them
      if (e.hp / e.maxHp > GOLEM_SCALE_MIN_HP_SHARE && e.peak < GOLEM_MAX_SCALED_PLAYERS) {
        e.peak = Math.min(GOLEM_MAX_SCALED_PLAYERS, Math.max(e.peak, e.attackers.size));
        const nm = computeGolemMaxHp(e.peak);
        if (nm > e.maxHp) { e.hp = Math.max(1, Math.round(e.hp * (nm / e.maxHp))); e.maxHp = nm; }
      }
    }
    e.hp = Math.max(0, e.hp - dmg);
    e.damage.set(holder, (e.damage.get(holder) || 0) + dmg);
    e.info.set(holder, { name: typeof conn.name === 'string' ? conn.name : 'A student', pid: pidOf(conn) });
    stats.hits++;
    if (crit) stats.crits++;
    ack({ ok: true, dmg, crit, hp: e.hp, maxHp: e.maxHp, myDamage: e.damage.get(holder) });
    stateDirty = true;
    if (e.hp <= 0) defeat(t);
    return true;
  }

  // ---- payouts ----
  /** Pay these damage rows, each holder in its own transaction; after each commit the holder's tabs are told. */
  function payRows(rows) {
    if (!econOk() || !store) return 0;
    const es = hub.econ.store;
    const ys = hub.year?.store;
    const txFn = typeof es.tx === 'function' ? es.tx : ys.tx;
    let n = 0;
    for (const row of rows) {
      const key = `${row.event_id}|${row.holder}`;
      if ((payFails.get(key) || 0) >= PAY_MAX_TRIES) continue;
      let r;
      try {
        r = txFn(() => store.payRowInTx(row, { econStore: es, yearStore: ys, at: now() }));
      } catch (x) {
        payFails.set(key, (payFails.get(key) || 0) + 1);
        stats.payoutErrors++;
        err('pay', x);
        continue;
      }
      payFails.delete(key);
      n++;
      if (r.code !== 'paid' && r.code !== 'capped') continue;
      stats.payouts++;
      log('golem_reward', { eventId: r.eventId, holder: r.holder, xp: r.xp, silver: r.silver, chest: r.chest, cosmetic: r.cosmetic || null, bound: r.bound });
      afterPay(r);
    }
    return n;
  }

  function afterPay(r) {
    try { hub.econ?.pushState?.(r.holder); } catch (x) { err('push', x); }
    try { hub.econ?.syncYear?.(r.holder, 'golem_reward'); } catch (x) { err('sync_year', x); }
    const frame = {
      t: GOLEM_MSG.reward, eventId: r.eventId, damage: r.damage, xp: r.xp, silver: r.silver, chest: r.chest,
      cosmetic: r.cosmetic, bound: r.bound,
    };
    if (r.cappedWb > 0) frame.cappedWb = r.cappedWb;
    if (r.pending > 0) frame.pending = r.pending;
    for (const e of conns.values()) {
      if (e.asked && usable(e.conn) && holderOf(e.conn) === r.holder) send(e.conn, frame);
    }
  }

  function payEvent(eventId) {
    try { return payRows(store.unpaidOf(eventId)); } catch (x) { err('pay_event', x); return 0; }
  }

  function payUnpaid() {
    if (closed || !store || !econOk()) return 0;
    try { return payRows(store.unpaid(100)); } catch (x) { err('pay_sweep', x); return 0; }
  }

  // ---- frames ----
  function onHello(conn) {
    const open = isOpen();
    send(conn, cfgFrame(open)); // the cfg again first: the client's code may load after the cfg sent at join
    if (!open) return;
    send(conn, stateFrame(conn));
  }

  function rateTake(e, t) {
    if (!e.bucket) e.bucket = new Bucket(GOLEM_RATE.perS, GOLEM_RATE.burst, t);
    return e.bucket.take(t);
  }

  // Raw WS interceptor: true when the frame was a golem_ message and is handled (or deliberately dropped) here.
  function handleRaw(conn, data, isBinary) {
    if (closed || isBinary || conn.closing || conn.closed || conn.phase !== 'live') return false;
    const len = data?.length ?? data?.byteLength ?? 0;
    if (len > 4096) return false; // far beyond anything of ours: the hub's own limits deal with it
    const str = typeof data === 'string' ? data : data.toString('utf8');
    if (!T_RE.test(str)) return false;
    let msg = null;
    try { msg = JSON.parse(str); } catch { msg = null; }
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.t !== 'string' || !msg.t.startsWith('golem_')) return false;

    const t = now();
    if (conn.buckets?.['*'] && !conn.buckets['*'].take(t)) return false; // a flood still scores at the hub
    const prevAt = conn.lastMsgAt;
    conn.lastMsgAt = t;
    conn.bytesIn = (conn.bytesIn || 0) + len;
    if (hub.stats) { hub.stats.msgsIn = (hub.stats.msgsIn || 0) + 1; hub.stats.bytesIn = (hub.stats.bytesIn || 0) + len; }
    stats.frames++;

    const e = entryOf(conn);
    e.asked = true;
    const isHit = msg.t === GOLEM_MSG.hit;
    const s = Number.isInteger(msg.s) ? msg.s : null;
    if (len > GOLEM_MAX_FRAME) {
      if (isHit) send(conn, { t: GOLEM_MSG.hitAck, eventId: ev?.eventId ?? null, s, ok: false, code: 'bad_args' });
      return true;
    }
    if (!rateTake(e, t)) {
      stats.rate++;
      if (isHit) send(conn, { t: GOLEM_MSG.hitAck, eventId: ev?.eventId ?? null, s, ok: false, code: 'rate' });
      return true;
    }
    try {
      if (msg.t === GOLEM_MSG.hello) onHello(conn);
      else if (isHit) {
        if (!isOpen()) send(conn, { t: GOLEM_MSG.hitAck, eventId: null, s, ok: false, code: 'golem_off' });
        else onHit(conn, msg, t, prevAt);
      }
      // any other golem_ type is dropped here, never passed to the hub
    } catch (x) {
      err(msg.t, x);
      if (isHit) send(conn, { t: GOLEM_MSG.hitAck, eventId: ev?.eventId ?? null, s, ok: false, code: 'internal' });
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
          if (e.asked && open) send(e.conn, stateFrame(e.conn, t));
        }
      }
      for (const [id, e] of conns) if (!usable(e.conn) || (hub.conns && hub.conns.get(id) !== e.conn)) conns.delete(id);
    }
    if (!isOpen()) return;
    try {
      if (t - lastSpawnPollAt >= SPAWN_POLL_MS) { lastSpawnPollAt = t; pollSpawnReq(t); }
      if (t - lastScheduleAt >= SCHEDULE_CHECK_MS) { lastScheduleAt = t; checkSchedule(t); }
      stepEvent(t);
      if (t - lastPayAt >= PAY_SWEEP_MS) { lastPayAt = t; payUnpaid(); }
      flushState(t);
    } catch (x) { err('tick', x); }
  }

  const unJoin = hub.onJoin(onJoin);
  const unTick = hub.onTick(onTick);

  const api = {
    get on() { return isOpen(); },
    get store() { return ensureStore(); },
    get refused() { return refused; },
    stats,
    isOpen,
    isActive: () => !closed && !!ev && ev.phase === 'active',
    phase,
    spot: () => ({ x: spot.x, y: spot.y, z: spot.z, rotY: spot.rotY }),
    /** A copy of the current event's numbers (tests, QA): null when idle. */
    state() {
      if (!ev) return null;
      return {
        eventId: ev.eventId, source: ev.source, dayKey: ev.dayKey, phase: ev.phase, landsAt: ev.landsAt, endsAt: ev.endsAt,
        hp: ev.hp, maxHp: ev.maxHp, peak: ev.peak, attackers: ev.attackers.size, damage: Object.fromEntries(ev.damage),
        wave: ev.wave ? { ...ev.wave } : null, nextWaveAt: ev.nextWaveAt, holdUntil: ev.holdUntil,
      };
    },
    spawnNow,
    /** Tests / QA: telegraph a shockwave now (the impact follows GOLEM_WAVE_TELEGRAPH_MS later). -> waveId | null */
    triggerWaveNow() {
      if (closed || !ev || ev.phase !== 'active' || ev.wave) return null;
      return telegraph(now());
    },
    payUnpaid,
    /** Tests: run the tick's checks now. */
    _tick: () => onTick(),
    _internals: { conns, stateFrame, segmentBlocked: (a, b, c, d, m) => segmentBlocked(buildings, a, b, c, d, m), buildings: () => buildings },
    close() {
      if (closed) return;
      try { if (ev?.phase === 'active' && store) abortCurrent(now(), 'close'); } catch { /* closing */ }
      ev = null;
      closed = true;
      try { unJoin?.(); } catch { /* hub gone */ }
      try { unTick?.(); } catch { /* hub gone */ }
      try { unhookEcon?.(); } catch { /* economy gone */ }
      unhookEcon = null; hookedEcon = null;
      for (const e of conns.values()) { unwrap(e); send(e.conn, cfgFrame(false)); }
      conns.clear();
      if (hub.golem === api) hub.golem = null;
    },
  };
  hub.golem = api;
  lastOpen = isOpen();
  lastCfgAt = now();
  for (const c of [...(hub.conns?.values?.() || [])]) onJoin(c);
  return api;
}
