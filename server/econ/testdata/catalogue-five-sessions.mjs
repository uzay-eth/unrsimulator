// Test-only loader hook (spec D6): Geology 1 needs 5 sessions instead of 4 (in both base and CREDITS_120 catalogs),
// so the catalogue's PASS_CAP becomes 5. Used by server/econ/catalogue.test.js through `node --import`; never loaded by
// the server.
import { registerHooks } from 'node:module';

const BASE_ANCHOR = '        sessionsRequired: SESSIONS_PER_COURSE,\n        credits: COURSE_CREDITS,\n';
const BASE_PATCH = "        sessionsRequired: dept.id === 'geology' && idx === 0 ? 5 : SESSIONS_PER_COURSE,\n        credits: COURSE_CREDITS,\n";
const EXP_ANCHOR = '      sessionsRequired: SESSIONS_PER_COURSE,\n      credits: COURSE_CREDITS,\n';
const EXP_PATCH = "      sessionsRequired: spec.id === 'geology-1' ? 5 : SESSIONS_PER_COURSE,\n      credits: COURSE_CREDITS,\n";

registerHooks({
  load(url, context, nextLoad) {
    const r = nextLoad(url, context);
    if (!url.endsWith('/shared/academics.js')) return r;
    let src = String(r.source);
    if (src.split(BASE_ANCHOR).length !== 2 || src.split(EXP_ANCHOR).length !== 2) {
      throw new Error('catalogue-five-sessions: anchor not found once in shared/academics.js');
    }
    src = src.replace(BASE_ANCHOR, BASE_PATCH);
    src = src.replace(EXP_ANCHOR, EXP_PATCH);
    return { ...r, source: src };
  },
});
