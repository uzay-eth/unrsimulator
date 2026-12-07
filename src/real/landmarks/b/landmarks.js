// T3b's modern landmarks for the `real` look, as landmark descriptors the engine's landmark loop already understands
// ({id, name, replaces, keepCollider, find, entrance, build}). Each keeps the classic entry's id, footprint ids,
// entrance and colliders, and draws the building from its reference sheet (board T3b.md).
import { LANDMARKS } from '../../../landmarks/index.js';
import { makeResolver } from './mats.js';
import { buildKnowledgeCenter } from './knowledge-center.js';
import { buildStudentUnion } from './student-union.js';
import { buildPlanetarium } from './planetarium.js';
import { buildStadium } from './stadium.js';
import { buildLawlor } from './lawlor.js';
import { buildPennington, buildWiegand, buildChurchFineArts, buildDavidson } from './others.js';

const BUILDERS = {
  'knowledge-center': buildKnowledgeCenter,
  'student-union': buildStudentUnion,
  'fleischmann-planetarium': buildPlanetarium,
  'mackay-stadium': buildStadium,
  'lawlor-events-center': buildLawlor,
  'pennington-sac': buildPennington,
  'wiegand-fitness': buildWiegand,
  'church-fine-arts': buildChurchFineArts,
  'davidson-math-science': buildDavidson,
};

// a new descriptor (no classic entry); docs/real/CONTRACT.md allows it for Davidson
const EXTRA = {
  'davidson-math-science': { name: 'Davidson Mathematics and Science Center', replaces: ['w354410048'], find: { name: 'Davidson Mathematics and Science Center' } },
};

export const T3B_IDS = Object.keys(BUILDERS);

/** Descriptors for the given material registry (anything with get(id) -> THREE.Material, or null for fallbacks). */
export function createT3bLandmarks(registry) {
  const resolve = makeResolver(registry);
  const out = [];
  for (const [id, fn] of Object.entries(BUILDERS)) {
    const classic = LANDMARKS.find((L) => L.id === id) || EXTRA[id] || null;
    out.push({
      id,
      name: classic?.name || id,
      replaces: classic?.replaces || [],
      keepCollider: classic?.keepCollider !== false,
      find: classic?.find,
      entrance: classic?.entrance ? classic.entrance.bind(classic) : undefined,
      build(ctx) {
        const g = fn(ctx, resolve, classic);
        if (g) g.name = 'landmark:' + id;
        return g;
      },
    });
  }
  return out;
}
