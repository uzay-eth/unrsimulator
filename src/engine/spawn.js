// Clear-arc Quad spawn jitter (first-10-min quick win #6): a normal default spawn lands on a clear arc
// 3.2-5.4 m around The Quad origin instead of exactly on it, so the player never materialises inside the
// ambient bots that spawn at the exact QUAD_SPAWN point. Pure ES module (no three.js, no DOM) so Node tests
// can run every rule directly against public/data/world.json.
//
// Browser-safe imports only: server/snow/protocol.js is a shared pure module the client already bundles
// (src/snow/state.js imports SNOW_PILES from the same file); shared/* and src/year/chapter/geometry.js are
// plain data/math shared by server and client.
import { SNOW_PILES } from '../../server/snow/protocol.js';
import { resolveGolemSpot } from '../../shared/golem.js';
import { quadFunSpots } from '../../shared/quadfun.js';
import { quadFrame, quadOutline } from '../../shared/quad-hub.js';
import { buildingAt, waterAt } from '../year/chapter/geometry.js';

// The Quad place point in public/data/world.json — the same point as server/ambient/sim/world.js QUAD_SPAWN
// (kept as a literal here: that file is server-side and pulls Node-only modules into the browser bundle).
export const QUAD_ORIGIN = Object.freeze({ x: 139.88, z: 507.26 });

// Deterministic open-lawn fallback when every jittered candidate is blocked (still on the clear arc:
// 3.38 m from the origin, clear of every pile / golem / attraction / building in world.json).
export const QUAD_SPAWN_FALLBACK = Object.freeze({ x: 143.2, z: 506.6, heading: -Math.PI / 2 });

const R_MIN = 3.2;        // spawn arc inner radius (>= 2.4 m away from the exact bot origin by construction)
const R_MAX = 5.4;        // spawn arc outer radius (always <= 6.5 m so server/hunt RESPAWN_M = 8 stays valid)
const R_HARD_MAX = 6.5;
const BOT_CLEAR = 2.4;    // never within this of the exact QUAD_SPAWN bot origin
const PILE_CLEAR = 2.6;   // clear of a snow pile's edge by at least this
const GOLEM_CLEAR = 10.5; // clear of the Snow Golem spot (HUB_CENTRE_RESERVED_R)
const ATTRACTION_CLEAR = 5.0;
const NPC_CLEAR = 2.2;

const r2 = (v) => Math.round(v * 100) / 100;

/** World positions of the Quad attractions (primary and fallback spots), or [] without a usable outline. */
export function quadAttractionWorldSpots(world) {
  try {
    const f = quadFrame(quadOutline(world));
    if (!f) return [];
    const spots = [...quadFunSpots({ profErrands: true }), ...quadFunSpots({})];
    const out = [];
    for (const s of spots) {
      const [x, z] = f.toWorld(s.lx, s.lz);
      if (Number.isFinite(x) && Number.isFinite(z)) out.push({ x, z });
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Pick a clear spawn point near The Quad for a normal default spawn.
 * opts: { world, heightAt, collision ({ solidAt }), npcs (array of {x,z} or a manager with talkables()),
 *         origin?, snowPiles?, golemSpot?, attractions? }.
 * -> { x, z, heading } — the first candidate (deterministic radius x bearing sweep) that clears every
 *    obstacle, else QUAD_SPAWN_FALLBACK. heading is always -Math.PI/2 (facing Morrill Hall / John Mackay).
 */
export function pickQuadSpawnPoint(opts = {}) {
  const world = opts.world || null;
  const heightAt = typeof opts.heightAt === 'function' ? opts.heightAt : () => 0;
  const collision = opts.collision || null;
  const solidAt = collision && typeof collision.solidAt === 'function'
    ? (x, y, z) => !!collision.solidAt(x, y, z)
    : () => false;
  const origin = opts.origin || QUAD_ORIGIN;
  const npcs = Array.isArray(opts.npcs)
    ? opts.npcs
    : (opts.npcs && typeof opts.npcs.talkables === 'function' ? opts.npcs.talkables() : []);
  const piles = opts.snowPiles || SNOW_PILES;
  const golem = opts.golemSpot || (world ? resolveGolemSpot(world, heightAt) : null);
  const attractions = opts.attractions || (world ? quadAttractionWorldSpots(world) : []);

  const clear = (x, z) => {
    const dOrigin = Math.hypot(x - origin.x, z - origin.z);
    if (dOrigin < R_MIN - 1e-9 || dOrigin > R_HARD_MAX + 1e-9) return false;
    if (dOrigin < BOT_CLEAR) return false; // exact QUAD_SPAWN bot origin (R_MIN already covers this; kept explicit)
    for (const p of piles || []) {
      if (Math.hypot(x - p.x, z - p.z) - (p.radius || 1.4) < PILE_CLEAR) return false;
    }
    if (golem && Math.hypot(x - golem.x, z - golem.z) < GOLEM_CLEAR) return false;
    for (const a of attractions || []) {
      if (Math.hypot(x - a.x, z - a.z) < ATTRACTION_CLEAR) return false;
    }
    for (const n of npcs || []) {
      if (n && Number.isFinite(n.x) && Number.isFinite(n.z) && Math.hypot(x - n.x, z - n.z) < NPC_CLEAR) return false;
    }
    if (solidAt(x, heightAt(x, z) + 1.0, z)) return false;
    if (world && (buildingAt(world, x, z) || waterAt(world, x, z))) return false;
    return true;
  };

  const rng = typeof opts.rng === 'function' ? opts.rng : Math.random;
  // Collect every clear candidate across the jitter arc (3.2-5.4 m, 10-degree steps) and pick one at random
  // so concurrent spawns spread cleanly across the Quad arc instead of stacking on a single point.
  const candidates = [];
  const radii = [R_MIN, 4.3, R_MAX];
  for (const r of radii) {
    for (let k = 0; k < 36; k++) {
      const a = (k / 36) * Math.PI * 2;
      const x = origin.x + Math.cos(a) * r;
      const z = origin.z + Math.sin(a) * r;
      if (clear(x, z)) candidates.push({ x: r2(x), z: r2(z), heading: -Math.PI / 2 });
    }
  }
  if (candidates.length) {
    const raw = Number(rng());
    const frac = Number.isFinite(raw) ? ((raw % 1) + 1) % 1 : 0;
    const idx = Math.min(candidates.length - 1, Math.floor(frac * candidates.length));
    return candidates[idx];
  }
  return { x: QUAD_SPAWN_FALLBACK.x, z: QUAD_SPAWN_FALLBACK.z, heading: QUAD_SPAWN_FALLBACK.heading };
}
