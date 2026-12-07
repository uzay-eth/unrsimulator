// Server-side movement authority: clamps each accepted state to what src/player/controller.js can do
// (walk 3.6, run 7.2, broom flight, jump 7.4 m/s) plus explicit teleports. The speed budget below still allows what an
// old cached client sent on a bike (9.5 to 13.5 m/s, downhill coast up to 17), so a stale client is never corrected for it.
import { MAX_SPEED, MAX_VSPEED, SPEED_SLACK, TELEPORT_COOLDOWN_MS, WORLD } from '../../shared/protocol.js';

export const TP_RADIUS = 30;          // the state after a teleport intent may land within 30 m of `to`
export const TP_WINDOW_MS = 5000;     // a teleport intent expires if no matching state arrives
// Highest y accepted for a state that skips the distance budget (first state of a session, teleport landing).
// public/data/terrain.bin spans y -9.2 .. 120.6 m; 200 leaves 80 m for roofs, the stadium and jumps, so a
// teleport cannot park a player in the sky (WORLD.maxY is 300). Above it the state is clamped and corrected.
export const SPAWN_MAX_Y = 200;
// Distance budget: refills at MAX_SPEED (m/s), holds at most one second of travel plus the slack, so
// bunched packets after a network stall pass, while a fast sender cannot exceed MAX_SPEED on average.
export const H_BUDGET_MAX = MAX_SPEED * 1 + SPEED_SLACK;
export const V_BUDGET_MAX = MAX_VSPEED * 1 + SPEED_SLACK;

export function createMover() {
  return { pos: null, at: 0, hb: H_BUDGET_MAX, vb: V_BUDGET_MAX, tp: null, lastTpAt: -Infinity };
}

// {t:'tp', to:[x,z]} -> 'ok' | 'invalid' | 'cooldown'
export function requestTeleport(mv, to, now) {
  if (!Array.isArray(to) || to.length !== 2) return 'invalid';
  const [x, z] = to;
  if (typeof x !== 'number' || typeof z !== 'number' || !Number.isFinite(x) || !Number.isFinite(z)) return 'invalid';
  if (x < WORLD.minX || x > WORLD.maxX || z < WORLD.minZ || z > WORLD.maxZ) return 'invalid';
  if (now - mv.lastTpAt < TELEPORT_COOLDOWN_MS) return 'cooldown';
  mv.lastTpAt = now;
  mv.tp = { x, z, until: now + TP_WINDOW_MS };
  return 'ok';
}

// st: output of validState. Returns {x, y, z, corrected, teleported, excess} and updates mv.pos.
export function applyState(mv, st, now) {
  const dtS = Math.max(0, (now - mv.at) / 1000);
  mv.at = now;
  mv.hb = Math.min(H_BUDGET_MAX, mv.hb + MAX_SPEED * dtS);
  mv.vb = Math.min(V_BUDGET_MAX, mv.vb + MAX_VSPEED * dtS);
  if (mv.tp && now > mv.tp.until) mv.tp = null;

  // first state of a session (spawn or reconnect) and a state that matches a pending teleport: accepted as is
  const first = !mv.pos;
  const tpOk = !first && mv.tp && Math.hypot(st.x - mv.tp.x, st.z - mv.tp.z) <= TP_RADIUS;
  if (first || tpOk) {
    if (tpOk) mv.tp = null;
    const y = Math.min(st.y, SPAWN_MAX_Y);
    mv.pos = { x: st.x, y, z: st.z };
    mv.hb = H_BUDGET_MAX; mv.vb = V_BUDGET_MAX;
    return { x: st.x, y, z: st.z, corrected: y !== st.y, teleported: !!tpOk, excess: st.y - y };
  }

  const p = mv.pos;
  let dx = st.x - p.x, dz = st.z - p.z, dy = st.y - p.y;
  const d = Math.hypot(dx, dz);
  let excess = 0;
  if (d > mv.hb) { const k = mv.hb / d; excess = d - mv.hb; dx *= k; dz *= k; mv.hb = 0; }
  else mv.hb -= d;
  const ady = Math.abs(dy);
  if (ady > mv.vb) { excess = Math.max(excess, ady - mv.vb); dy = Math.sign(dy) * mv.vb; mv.vb = 0; }
  else mv.vb -= ady;
  p.x += dx; p.y += dy; p.z += dz;
  return { x: p.x, y: p.y, z: p.z, corrected: excess > 0.01, teleported: false, excess };
}
