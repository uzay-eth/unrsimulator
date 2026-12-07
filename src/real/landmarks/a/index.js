import { compactLandmarkGroups } from './arch.js';
import { MORRILL_HALL_REAL } from './morrill-hall.js';
import { MACKAY_MINES_REAL } from './mackay-mines.js';
import { THE_QUAD_REAL } from './the-quad.js';
import { MANZANITA_LAKE_REAL } from './manzanita-lake.js';
import {
  LINCOLN_HALL_REAL,
  MANZANITA_HALL_REAL,
  FRANDSEN_HUMANITIES_REAL,
  THOMPSON_BUILDING_REAL,
} from './historic-halls-1.js';
import {
  MACKAY_SCIENCE_REAL,
  PALMER_ENGINEERING_REAL,
  CLARK_ADMINISTRATION_REAL,
  JONES_CENTER_REAL,
  VIRGINIA_STREET_GYM_REAL,
} from './historic-halls-2.js';

export const LANDMARKS_A = [
  MORRILL_HALL_REAL,
  MACKAY_MINES_REAL,
  THE_QUAD_REAL,
  MANZANITA_LAKE_REAL,
  LINCOLN_HALL_REAL,
  MANZANITA_HALL_REAL,
  FRANDSEN_HUMANITIES_REAL,
  THOMPSON_BUILDING_REAL,
  MACKAY_SCIENCE_REAL,
  PALMER_ENGINEERING_REAL,
  CLARK_ADMINISTRATION_REAL,
  JONES_CENTER_REAL,
  VIRGINIA_STREET_GYM_REAL,
];

const _hookedScenes = new WeakSet();

/**
 * Install a per-scene one-shot onBeforeRender compaction hook (chaining any prior callback).
 * Every T3a landmark builds and returns its own complete visible THREE.Group independently,
 * so single-landmark builds, partial failures, and retries never drop or duplicate geometry.
 * Before the first rendered frame, all attached T3a groups in `scene` are compacted in-place
 * by shared T1 material (~167 -> 29 draw calls, 17 shadow casters).
 */
function ensureSceneCompactionHook(scene) {
  if (!scene || _hookedScenes.has(scene)) return;
  _hookedScenes.add(scene);
  const prev = scene.onBeforeRender;
  scene.onBeforeRender = function t3aCompactBeforeRender(...args) {
    const pending = [];
    for (const child of scene.children) {
      if (child && child.isGroup && child.userData && child.userData._t3aLandmark && !child.userData._t3aCompacted && child.children.length > 0) {
        pending.push(child);
      }
    }
    if (pending.length >= 2) {
      compactLandmarkGroups(pending, 't3a_historic_core');
    }
    // Restore original callback after compaction runs once (safe if additional hooks were chained later)
    if (scene.onBeforeRender === t3aCompactBeforeRender) {
      scene.onBeforeRender = prev;
    }
    if (typeof prev === 'function') {
      prev.apply(this, args);
    }
  };
}

/**
 * Real skin lane T3a entry point (docs/real/CONTRACT.md).
 * Returns { landmarks: [descriptor, ...] } replacing all 13 pre-1960 historic core landmarks.
 */
export function register(regCtx) {
  if (regCtx && regCtx.scene) {
    ensureSceneCompactionHook(regCtx.scene);
  }
  const wrapped = LANDMARKS_A.map((lm) => ({
    id: lm.id,
    name: lm.name,
    replaces: lm.replaces,
    keepCollider: lm.keepCollider,
    find: lm.find,
    photo: lm.photo,
    entrance: lm.entrance ? lm.entrance.bind(lm) : undefined,
    build(ctx) {
      const g = lm.build(ctx);
      if (g && g.isGroup) {
        g.userData._t3aLandmark = true;
        g.userData._t3aCompacted = false;
        if (ctx && ctx.scene) {
          ensureSceneCompactionHook(ctx.scene);
        }
      }
      return g;
    },
  }));
  return { landmarks: wrapped };
}
