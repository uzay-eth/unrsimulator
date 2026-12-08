// Test-only loader hook (spec D6): the course catalogue in shared/academics.js gains one extra unplanned Geology
// course (geology-99, prereq geology-4) in both the 36-course base catalog and the 56-course CREDITS_120 catalog so
// it never collides with real course IDs (e.g. geology-5 = GEOL 102). Used by server/econ/catalogue.test.js through
// `node --import`; never loaded by the server.
import { registerHooks } from 'node:module';

const BASE_ANCHOR = "    ['Geological Sciences Capstone', 'first-building'],\n";
const BASE_ID_ANCHOR = '      const id = `${dept.id}-${tier}`;\n';
const BASE_ID_PATCH = "      const id = dept.id === 'geology' && tier === 5 ? 'geology-99' : `${dept.id}-${tier}`;\n";
const BASE_EXTRA = "    ['Geology Field Research', 'library'],\n";

const EXP_ANCHOR = "    { id: 'geology-4', code: 'GEOL 451', levelBand: 400, coreObjective: 'CO13/CO14', title: 'Geological Sciences Capstone', questId: 'first-building', prereq: 'geology-3' },\n";
const EXP_EXTRA = "    { id: 'geology-99', code: 'GEOL 499', levelBand: 400, coreObjective: null, title: 'Geology Field Research', questId: 'library', prereq: 'geology-4' },\n";

registerHooks({
  load(url, context, nextLoad) {
    const r = nextLoad(url, context);
    if (!url.endsWith('/shared/academics.js')) return r;
    let src = String(r.source);
    if (!src.includes(BASE_ANCHOR) || !src.includes(BASE_ID_ANCHOR) || !src.includes(EXP_ANCHOR)) {
      throw new Error('catalogue-plus-one: anchor not found in shared/academics.js');
    }
    src = src.replace(BASE_ANCHOR, BASE_ANCHOR + BASE_EXTRA);
    src = src.replace(BASE_ID_ANCHOR, BASE_ID_PATCH);
    src = src.replace(EXP_ANCHOR, EXP_ANCHOR + EXP_EXTRA);
    return { ...r, source: src };
  },
});
