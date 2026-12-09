// Server-side broom flight state & proximity-scoped relay (src/fly / server/fly).
// Protocol:
//   Client -> Server: { t: 'broom', on: true | false }
//   Server -> Client: { t: 'broom', id, on: true | false }
// Security & compatibility:
//   - Strictly proximity-scoped to NEAR_RADIUS (150 m): a viewer ONLY receives broom state for
//     flyers that are both in `c.known` and within NEAR_RADIUS horizontally. Leaving NEAR_RADIUS
//     sends `{ t: 'broom', id, on: false }` so distant viewers never learn or retain broom state,
//     and re-entering NEAR_RADIUS re-syncs `{ t: 'broom', id, on: true }` automatically.
//   - Echoes authoritative `{ t: 'broom', id: conn.id, on }` back to the sender so clients detect
//     and recover from rate-limit drops without desync.
//   - Old clients ignore unknown JSON message type 'broom' (src/net/link.js default branch) and
//     still render the flying player smoothly at (x, y, z) via existing 10 Hz binary snapshots.
//   - Zero messages sent when nobody is flying; zero disk storage; zero per-guest persistence.
//   - Notifies `hub.hunt?.onBroom?.(conn, on, t)` so the hunt blocks pickups in the air and never
//     mistakes a flight path for a walked path.
import { BROOM_TYPE, NEAR_RADIUS, validBroom } from '../../shared/protocol.js';
import { bool } from '../core/config.js';

const WS_OPEN = 1;
const RELAY_SKIP_BYTES = 256 * 1024; // match hub snapSkipBytes so cosmetic relays never starve slow readers
const NEAR_R2 = NEAR_RADIUS * NEAR_RADIUS;

export function isBroomEnabled(env = process.env) {
  return bool(env?.BROOM_ENABLED, true);
}

export function createFly(hub, env = process.env, opts = {}) {
  if (!opts.force && !isBroomEnabled(env)) return null;

  const flying = new Map();      // flyerConn.id -> flyerConn
  const viewerKnown = new Map(); // viewerConn.id -> Set<flyerId>
  let closed = false;

  const stats = {
    mounts: 0,
    dismounts: 0,
    relaysSent: 0,
  };

  // The "on" frame. With the Broom Master attached (server/broom, BROOM_UPGRADES=1) it carries what the flyer's broom
  // looks like, { w, lv }; for the plain starter broom, and always without that module, it is the frame it always was.
  function onFrame(flyer) {
    let skin = null;
    try { skin = hub.broom?.skinOf?.(flyer) || null; } catch { skin = null; }
    return skin ? { t: BROOM_TYPE, id: flyer.id, on: true, w: skin.w, lv: skin.lv } : { t: BROOM_TYPE, id: flyer.id, on: true };
  }

  function canSend(c) {
    return !!c && !c.closing && !c.closed && c.ws?.readyState === WS_OPEN && c.ws.bufferedAmount <= RELAY_SKIP_BYTES;
  }

  function inNearRange(viewer, flyer) {
    if (!viewer || !flyer || viewer === flyer) return false;
    if (!viewer.ready || !flyer.ready || !viewer.known?.has(flyer.id)) return false;
    const dx = viewer.pos.x - flyer.pos.x;
    const dz = viewer.pos.z - flyer.pos.z;
    return dx * dx + dz * dz <= NEAR_R2;
  }

  function relayState(flyer, on, frame) {
    // Relay strictly to live viewers within NEAR_RADIUS who already know this flyer
    for (const c of hub.conns.values()) {
      if (c === flyer) continue;
      if (on) {
        if (!inNearRange(c, flyer) || !canSend(c)) continue; // onTick will catch up on entry / drain
        let set = viewerKnown.get(c.id);
        if (!set) {
          set = new Set();
          viewerKnown.set(c.id, set);
        }
        if (!set.has(flyer.id)) {
          set.add(flyer.id);
          if (hub.send(c, frame)) stats.relaysSent++;
        }
      } else {
        const set = viewerKnown.get(c.id);
        if (set && set.has(flyer.id)) {
          if (canSend(c)) {
            if (hub.send(c, frame)) stats.relaysSent++;
            set.delete(flyer.id);
            if (set.size === 0) viewerKnown.delete(c.id);
          }
          // If congested, keep flyer.id in `set` so onTick sends on:false once socket drains
        }
      }
    }
  }

  function onMessage(conn, msg, t) {
    if (closed || !conn || conn.closing || conn.closed || conn.phase !== 'live') return true;
    const v = validBroom(msg);
    if (!v) return false; // hub counts invalid shape as violation

    conn.meta ||= {};
    const prev = Boolean(conn.meta.broom);
    const frame = v.on ? onFrame(conn) : { t: BROOM_TYPE, id: conn.id, on: false };

    if (prev === v.on) {
      // Idempotent toggle: still echo authoritative state to sender so client sync settles cleanly
      if (canSend(conn)) hub.send(conn, frame);
      return true;
    }

    conn.meta.broom = v.on;
    if (v.on) {
      flying.set(conn.id, conn);
      stats.mounts++;
    } else {
      flying.delete(conn.id);
      stats.dismounts++;
    }

    // Echo authoritative state back to sender
    if (canSend(conn)) hub.send(conn, frame);

    // Notify hunt authority immediately (withdraws finds, marks air jump, blocks pickups)
    try {
      hub.hunt?.onBroom?.(conn, v.on, t);
    } catch (e) {
      hub.log('hunt_error', { where: 'onBroom', err: e.stack });
    }

    relayState(conn, v.on, frame);
    return true;
  }

  // Server-driven broom mount/dismount for an ambient simulated student (server/ambient/sim).
  // Relays the exact same proximity-scoped { t: 'broom', id, on } frames to nearby real players.
  function setAmbient(bot, on) {
    if (closed || !bot || hub.bots?.get(bot.id) !== bot) return false;
    const next = Boolean(on);
    bot.meta ||= {};
    const prev = Boolean(bot.meta.broom);
    if (prev === next && flying.has(bot.id) === next) return true;

    bot.meta.broom = next;
    if (next) {
      flying.set(bot.id, bot);
      stats.mounts++;
    } else {
      flying.delete(bot.id);
      stats.dismounts++;
    }
    relayState(bot, next, next ? onFrame(bot) : { t: BROOM_TYPE, id: bot.id, on: false });
    return true;
  }

  function onTick() {
    if (closed || (flying.size === 0 && viewerKnown.size === 0)) return;

    // Prune stale flyers first (both real players and ambient bots).
    // Keep pre-first-state real mounts (`!flyer.ready`) registered; `inNearRange` gates delivery until ready.
    for (const [fid, flyer] of flying) {
      const live = hub.conns.get(fid) === flyer || hub.bots?.get(fid) === flyer;
      if (flyer.closing || flyer.closed || flyer.phase === 'gone' || !live) {
        flying.delete(fid);
      }
    }

    // Sync flying state strictly within NEAR_RADIUS:
    //  - deliver on:true when a flyer enters NEAR_RADIUS (or returns after stale drop)
    //  - deliver on:false when a flyer dismounts or leaves NEAR_RADIUS (retrying after backpressure)
    for (const c of hub.conns.values()) {
      if (c.closing || c.closed || c.ws?.readyState !== WS_OPEN) continue;
      let set = viewerKnown.get(c.id);

      if (set) {
        for (const fid of set) {
          const flyer = flying.get(fid);
          if (!c.known?.has(fid)) {
            set.delete(fid);
          } else if (!flyer || !inNearRange(c, flyer)) {
            if (canSend(c)) {
              if (hub.send(c, { t: BROOM_TYPE, id: fid, on: false })) stats.relaysSent++;
              set.delete(fid);
            }
          }
        }
      }

      if (flying.size > 0 && canSend(c)) {
        for (const [fid, flyer] of flying) {
          if (!inNearRange(c, flyer)) continue;
          if (!set) {
            set = new Set();
            viewerKnown.set(c.id, set);
          }
          if (!set.has(fid)) {
            set.add(fid);
            if (hub.send(c, onFrame(flyer))) stats.relaysSent++;
          }
        }
      }

      if (set && set.size === 0) viewerKnown.delete(c.id);
    }

    // Prune viewer entries for departed connections
    for (const vid of viewerKnown.keys()) {
      if (!hub.conns.has(vid)) viewerKnown.delete(vid);
    }
  }

  function onLeave(conn) {
    if (!conn) return;
    if (conn.meta) conn.meta.broom = false;
    flying.delete(conn.id);
    viewerKnown.delete(conn.id);
    for (const set of viewerKnown.values()) set.delete(conn.id);
  }

  // The flyer's broom changed its look in the air (server/broom: its holder changed): the viewers who know it flying
  // are sent the "on" frame again with the new look. A viewer whose socket is congested keeps the old look until the
  // flyer's next mount.
  function reskin(flyer) {
    if (closed || !flyer || flying.get(flyer.id) !== flyer) return;
    const frame = onFrame(flyer);
    for (const [vid, set] of viewerKnown) {
      if (!set.has(flyer.id)) continue;
      const c = hub.conns.get(vid);
      if (c && canSend(c) && hub.send(c, frame)) stats.relaysSent++;
    }
  }

  const unTick = hub.onTick(onTick);

  return {
    handles: [BROOM_TYPE],
    onMessage,
    setAmbient,
    reskin,
    onLeave,
    isFlying(id) { return flying.has(id); },
    stats,
    close() {
      if (closed) return;
      // Flush dismount frames to every nearby viewer so detaching + closing a relay never leaves stale brooms
      for (const [vid, set] of viewerKnown) {
        const viewer = hub.conns.get(vid);
        if (!viewer || viewer.closing || viewer.closed) continue;
        for (const fid of set) {
          if (hub.send(viewer, { t: BROOM_TYPE, id: fid, on: false })) stats.relaysSent++;
        }
      }
      for (const flyer of flying.values()) {
        if (flyer?.meta) flyer.meta.broom = false;
      }
      closed = true;
      unTick?.();
      flying.clear();
      viewerKnown.clear();
    },
  };
}
