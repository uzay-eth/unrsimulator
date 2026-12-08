// Modern landmarks for the `real` look, as landmark descriptors the engine's landmark loop already understands
// ({id, name, replaces, keepCollider, find, entrance, build}). Each keeps the classic entry's id, footprint ids,
// entrance and colliders, and draws the building from its reference sheet.
// Import only the 8 classic descriptors whose colliders are reused (leaving historic-halls/morrill/etc. out of the real skin).
import { KNOWLEDGE_CENTER } from '../../../landmarks/knowledge-center.js';
import { STUDENT_UNION } from '../../../landmarks/student-union.js';
import { FLEISCHMANN_PLANETARIUM } from '../../../landmarks/fleischmann-planetarium.js';
import { MACKAY_STADIUM } from '../../../landmarks/mackay-stadium.js';
import { LAWLOR_EVENTS_CENTER } from '../../../landmarks/lawlor-events-center.js';
import { PENNINGTON_SAC } from '../../../landmarks/pennington-sac.js';
import { WIEGAND_FITNESS } from '../../../landmarks/wiegand-fitness.js';
import { CHURCH_FINE_ARTS } from '../../../landmarks/church-fine-arts.js';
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

const CLASSIC_BY_ID = {
  'knowledge-center': KNOWLEDGE_CENTER,
  'student-union': STUDENT_UNION,
  'fleischmann-planetarium': FLEISCHMANN_PLANETARIUM,
  'mackay-stadium': MACKAY_STADIUM,
  'lawlor-events-center': LAWLOR_EVENTS_CENTER,
  'pennington-sac': PENNINGTON_SAC,
  'wiegand-fitness': WIEGAND_FITNESS,
  'church-fine-arts': CHURCH_FINE_ARTS,
  'davidson-math-science': { name: 'Davidson Mathematics and Science Center', replaces: ['w354410048'], find: { name: 'Davidson Mathematics and Science Center' } },
};

export const T3B_IDS = Object.keys(BUILDERS);

/** Descriptors for the given material registry (anything with get(id) -> THREE.Material, or null for fallbacks). */
export function createT3bLandmarks(registry) {
  const resolve = makeResolver(registry);
  const out = [];
  for (const [id, fn] of Object.entries(BUILDERS)) {
    const classic = CLASSIC_BY_ID[id] || null;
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
