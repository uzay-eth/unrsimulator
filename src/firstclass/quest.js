// FIRST_CLASS: the guided quest "Attend your first class" (docs/designs/first-class.md, "What the player sees" 3).
// Pure: no DOM, no Three.js. src/mmo/index.js puts it in the quest line right after NevadaFIT, built fresh from live
// state on every call (never cached), the way src/mmo/guide/year.js builds the First Year chapters.
//
// The quest pays nothing of its own and is never claimed from the server: it is finished (`done: true`, which
// src/mmo/quests.js isQuestDone reads) exactly when the server says GEOL 101 is passed. Its kind, 'class', is none of
// the kinds the quest code acts on: not 'errand' (src/mmo/index.js checkErrands would complete it on arrival), not
// 'collect' and not 'year'. So standing at the building, or flying over it, never finishes it.
import { BOOKS_PER_COURSE, DEPARTMENTS } from '../../shared/academics.js';
import { FIRST_CLASS_QUEST_ID, firstClassStep } from '../../shared/first-class.js';

export const FIRST_CLASS_TITLE = 'Attend your first class';
export const FIRST_CLASS_KIND = 'class';
/** The department prompt with its Start lesson button shows within this many metres of the footprint (declare-ui.js). */
export const LESSON_PROMPT_M = 18;

// tracker lines, one per step (each fits the phone tracker: 194 px, two lines at 11.5 px)
export const ACTIONS = Object.freeze({
  walk: 'Walk to Laxalt Mineral Engineering',
  land: 'Land to check in',
  dismount: 'Get off to check in',
  start: 'Start the GEOL 101 lesson',
  finish: 'Finish the GEOL 101 lesson',
  claim: 'Claim your Skill Books in the Bag',
});
/** The read step's line: the count is in it, as the tracker shows a count only for a collecting quest. */
export const readAction = (read, need) => `Read GEOL 101 Skill Books (Bag) ${read}/${need}`;

const PLACE = 'Paul Laxalt Mineral Engineering';
const PLACE_LABEL = 'Laxalt Mineral Engineering';
const ASK = "Your first class is GEOL 101 at Laxalt Mineral Engineering, a minute's walk from the statue. Walk in on foot, take the lesson, then read the 3 Skill Books it gives you. That passes the course: +3 credits.";

const count = (v) => (Number.isInteger(v) && v > 0 ? v : 0);

/**
 * This course's Skill Books (`book.<courseId>`) from ECON's state (src/econ/client.js): in the Bag and in Pending
 * (the default), or in one `place` only.
 */
export function heldBooks(econ, courseId, place = null) {
  if (!econ || !Array.isArray(econ.items) || typeof courseId !== 'string') return 0;
  const kind = `book.${courseId}`;
  let n = 0;
  for (const it of econ.items) {
    if (!it || it.kind !== kind) continue;
    if (place ? it.place === place : (it.place === 'bag' || it.place === 'pending')) n += count(it.qty);
  }
  return n;
}

/**
 * A declared player reads course books only for the courses on the plan (ECON state.enrol[].courseId). True when the
 * course can be read by this player: undeclared (every new player), or declared with it on the plan. A declared player
 * whose ECON state has not arrived: false (not known yet).
 */
export function onPlan(academics, econ, courseId) {
  if (!academics?.department) return true;
  if (!econ || !Array.isArray(econ.enrol)) return false;
  return econ.enrol.some((e) => e && e.courseId === courseId);
}

/** A lesson of this course (or, with no course named, of its department) is running now (YEAR state.activeClass). */
export function lessonRunning(academics, cfg) {
  const ac = academics?.activeClass;
  if (!ac || !cfg) return false;
  return ac.courseId ? ac.courseId === cfg.courseId : ac.deptId === cfg.deptId;
}

function pointInPoly(fp, x, z) {
  let inside = false;
  for (let i = 0, j = fp.length - 1; i < fp.length; j = i++) {
    const xi = fp[i][0], zi = fp[i][1], xj = fp[j][0], zj = fp[j][1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
function segDist(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, len2 = dx * dx + dz * dz;
  if (len2 <= 1e-9) return Math.hypot(px - ax, pz - az);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

/**
 * Metres from (x, z) to the department's building: to its footprint when the world has it (0 inside), else to its
 * place point; Infinity when neither is known. The same measure as src/year/academics/declare-ui.js nearbyDepartment.
 */
export function distToDepartment(world, deptId, x, z) {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return Infinity;
  const dept = DEPARTMENTS.find((d) => d.id === deptId);
  if (!dept) return Infinity;
  const b = (world?.buildings || []).find((v) => v && v.id === dept.buildingRef) || null;
  const fp = b?.fp;
  if (Array.isArray(fp) && fp.length >= 3) {
    if (pointInPoly(fp, x, z)) return 0;
    let best = Infinity;
    for (let i = 0, j = fp.length - 1; i < fp.length; j = i++) best = Math.min(best, segDist(x, z, fp[j][0], fp[j][1], fp[i][0], fp[i][1]));
    return best;
  }
  const p = (world?.places || []).find((v) => v && typeof v.name === 'string' && v.name.toLowerCase() === dept.place.toLowerCase());
  return p && Number.isFinite(p.x) && Number.isFinite(p.z) ? Math.hypot(x - p.x, z - p.z) : Infinity;
}

const onFoot = (mode) => !mode || mode === 'walk';

/**
 * The quest line's first-class entry: [] or [quest].
 *   cfg        api.academics.firstClass ({ courseId, deptId, books }) or null (switch off)
 *   academics  YEAR state (api.academics.getState()): coursesCompleted, courseSessions, activeClass, serverAuthoritative
 *   econ       ECON state (api.econ.state): progress, items
 *   canStudy   the player may study (not a visitor)
 *   player     { x, z, mode } (engine.player), for the at-the-building lines only
 *   world      engine.world (footprints)
 *   seen       ids of quests already offered: a player who passed GEOL 101 without ever being offered this quest never
 *              sees it (the spec: "a returning player who already passed GEOL 101 never sees it")
 * [] when the switch is off, before the first YEAR state, or for a visitor: the line is then today's line. [] too for a
 * declared player without GEOL 101 on the plan (or whose ECON state has not come): such a player cannot read its books,
 * so the quest could never finish and would hold the whole line. A finished quest holds nothing and stays.
 */
export function firstClassQuests({ cfg = null, academics = null, econ = null, canStudy = false, player = null, world = null, seen = null } = {}) {
  if (!cfg || !canStudy) return [];
  if (!academics || academics.serverAuthoritative !== true) return [];
  const st = firstClassStep({
    cfg,
    completed: academics.coursesCompleted,
    lessons: academics.courseSessions?.[cfg.courseId]?.count,
    read: econ?.progress?.[cfg.courseId],
    held: heldBooks(econ, cfg.courseId),
  });
  if (st.step === 'off') return [];
  const done = st.step === 'done';
  if (done && Array.isArray(seen) && !seen.includes(FIRST_CLASS_QUEST_ID)) return [];
  if (!done && !onPlan(academics, econ, cfg.courseId)) return [];
  const need = st.need || BOOKS_PER_COURSE;
  let action, place = PLACE, badge = '';
  if (done) {
    action = ACTIONS.walk; // not shown: a finished quest is never the current one
  } else if (st.step === 'read') {
    // books still in Pending cannot be read until they are claimed into the Bag
    action = heldBooks(econ, cfg.courseId, 'bag') > 0 ? readAction(st.read, need) : ACTIONS.claim;
    badge = `${st.read}/${need}`;
    place = ''; // no place: resolvePlaceTarget returns null, nothing points at the building any more
  } else if (lessonRunning(academics, cfg)) {
    action = ACTIONS.finish;
  } else {
    const near = player && distToDepartment(world, cfg.deptId, player.x, player.z) <= LESSON_PROMPT_M;
    if (!near) action = ACTIONS.walk;
    else if (onFoot(player.mode)) action = ACTIONS.start;
    else action = player.mode === 'broom' ? ACTIONS.land : ACTIONS.dismount;
  }
  return [{
    id: FIRST_CLASS_QUEST_ID,
    kind: FIRST_CLASS_KIND,
    title: FIRST_CLASS_TITLE,
    giver: 'GEOL 101',
    role: 'Your first class',
    place,
    placeLabel: place ? PLACE_LABEL : '',
    xp: 0,
    ask: ASK,
    action,
    badge,
    step: st.step,
    done,
  }];
}

/** The ctx for firstClassQuests from the live page; nothing here throws when api.academics or api.econ is missing. */
export function firstClassCtx({ api = null, player = null, world = null, canStudy = false, seen = null } = {}) {
  const acad = api?.academics || null;
  let academics = null;
  try { academics = acad?.getState?.() || null; } catch { academics = null; }
  return {
    cfg: acad?.firstClass ?? null,
    academics,
    econ: api?.econ?.state || null,
    canStudy: !!canStudy,
    player,
    world,
    seen,
  };
}

const isAugust = (ry) => !!ry && (ry.chapterId === 'august' || ry.id === 'year-august');

/**
 * Hold a running First Year chapter back so the first-class quest is offered right after NevadaFIT: true only while the
 * quest is in the line and not done, NevadaFIT is done, and the running chapter is August. September and October always
 * win, as today.
 */
export function holdsBackYear({ quest = null, nevadafitDone = false, runningYear = null } = {}) {
  return !!(quest && quest.id === FIRST_CLASS_QUEST_ID && quest.done !== true && nevadafitDone === true
    && runningYear && runningYear.done !== true && isAugust(runningYear));
}

/** The `runningYear` to give the quest line: null while holdsBackYear, else the running chapter unchanged. */
export function runningYearFor(opts = {}) {
  return holdsBackYear(opts) ? null : (opts.runningYear ?? null);
}
