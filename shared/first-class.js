// FIRST_CLASS: the guided first class (docs/designs/first-class.md). Pure module: no DOM, no Node APIs.
//
// Server switch FIRST_CLASS=1 (default off; needs YEAR and ECON's books rule). While it is on:
//   - one course, FIRST_CLASS_COURSE_ID (GEOL 101), is passed at FIRST_CLASS_BOOKS Skill Books read instead of
//     BOOKS_PER_COURSE. Every other course keeps BOOKS_PER_COURSE. A course is passed once per player, so the lower
//     number is used once per player.
//   - the server says so in `year_cfg.firstClass` ({ courseId, deptId, books }); the client follows that and nothing else.
// FIRST_CLASS_BOOKS equals LESSON_BOOKS: one counted lesson hands exactly the books the first course needs, so no new
// item is granted anywhere.
import { BOOKS_PER_COURSE, COURSE_CREDITS, courseById, coursesForCatalog } from './academics.js';

export const FIRST_CLASS_COURSE_ID = 'geology-1';
export const FIRST_CLASS_DEPT_ID = 'geology';
export const FIRST_CLASS_BOOKS = 3;
/** The quest's id in the client quest line (never a server quest reward: the quest pays nothing of its own). */
export const FIRST_CLASS_QUEST_ID = 'first-class';

const asCount = (v) => (Number.isInteger(v) && v > 0 ? v : 0);

/** Skill Books read that pass `courseId`: FIRST_CLASS_BOOKS for the first-class course while the switch is on. */
export function booksToPass(courseId, firstClassOn = false) {
  return firstClassOn === true && courseId === FIRST_CLASS_COURSE_ID ? FIRST_CLASS_BOOKS : BOOKS_PER_COURSE;
}

/** The `year_cfg.firstClass` payload while the switch is on; null while it is off. */
export function firstClassCfg(on) {
  return on === true ? { courseId: FIRST_CLASS_COURSE_ID, deptId: FIRST_CLASS_DEPT_ID, books: FIRST_CLASS_BOOKS } : null;
}

/**
 * Strict read of a `year_cfg.firstClass` value on the client: the one course this build knows, with a whole number of
 * books in 1..BOOKS_PER_COURSE. Anything else is "off" (null).
 */
export function parseFirstClassCfg(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  if (v.courseId !== FIRST_CLASS_COURSE_ID || v.deptId !== FIRST_CLASS_DEPT_ID) return null;
  if (!Number.isInteger(v.books) || v.books < 1 || v.books > BOOKS_PER_COURSE) return null;
  return { courseId: v.courseId, deptId: v.deptId, books: v.books };
}

/** Books that pass `courseId` for a client holding the parsed cfg (null: switch off). */
export function booksToPassFor(courseId, cfg) {
  return cfg && courseId === cfg.courseId ? cfg.books : BOOKS_PER_COURSE;
}

/**
 * Where a player stands on the first class, from server state only.
 *   cfg        parsed year_cfg.firstClass (null: off)
 *   completed  passed course ids (YEAR state.coursesCompleted)
 *   lessons    counted lessons of the first-class course (YEAR state.courseSessions[courseId].count)
 *   read       Skill Books read for it (ECON state.progress[courseId])
 *   held       its Skill Books in the Bag or Pending (ECON state items of kind `book.<courseId>`)
 * -> { step, read, need, held, lessons }
 *   off     the switch is off
 *   attend  nothing to read yet: go to the building and take a lesson
 *   read    books in hand and the course not passed: read them
 *   done    the course is passed
 */
export function firstClassStep({ cfg = null, completed = [], lessons = 0, read = 0, held = 0 } = {}) {
  if (!cfg) return { step: 'off', read: 0, need: 0, held: 0, lessons: 0 };
  const need = cfg.books;
  const done = completed instanceof Set ? completed.has(cfg.courseId) : Array.isArray(completed) && completed.includes(cfg.courseId);
  const r = Math.min(need, asCount(read));
  const h = asCount(held);
  const n = asCount(lessons);
  if (done) return { step: 'done', read: need, need, held: h, lessons: n };
  return { step: h > 0 ? 'read' : 'attend', read: r, need, held: h, lessons: n };
}

/**
 * The course whose +3 credits are nearest, for "Next +3 cr: X/Y". Open courses are unfinished with the prerequisite
 * passed; a declared player counts only the courses on the plan (`enrolled`), as the read rule does. Order: the most
 * of its need already read (by share, then by books left), then the first-class course, then catalogue order.
 *   -> { courseId, code, title, read, need, credits } or null when nothing is open.
 */
export function nextCredits({ cfg = null, catalogue = null, credits120 = true, completed = [], progress = null, declared = false, enrolled = [] } = {}) {
  const list = Array.isArray(catalogue) ? catalogue : coursesForCatalog({ credits120 });
  const done = completed instanceof Set ? completed : new Set(Array.isArray(completed) ? completed : []);
  const plan = new Set(Array.isArray(enrolled) ? enrolled : []);
  let best = null;
  list.forEach((c, i) => {
    if (!c || done.has(c.id)) return;
    if (c.prereq && !done.has(c.prereq)) return;
    if (declared && !plan.has(c.id)) return;
    const need = booksToPassFor(c.id, cfg);
    const read = Math.min(need, asCount(progress?.[c.id]));
    const cand = { c, read, need, left: need - read, share: read / need, first: cfg && c.id === cfg.courseId ? 0 : 1, i };
    if (!best
      || cand.share > best.share
      || (cand.share === best.share && (cand.left < best.left
        || (cand.left === best.left && (cand.first < best.first || (cand.first === best.first && cand.i < best.i)))))) best = cand;
  });
  if (!best) return null;
  const c = best.c;
  return { courseId: c.id, code: c.code || '', title: c.title, read: best.read, need: best.need, credits: Number(c.credits) || COURSE_CREDITS };
}

/** "Next +3 cr: GEOL 101 1/3 books" (the code is left out when the catalogue has none); '' for null. */
export function nextCreditsText(n) {
  if (!n) return '';
  return `Next +${n.credits} cr: ${n.code ? n.code + ' ' : ''}${n.read}/${n.need} books`;
}

/** The first-class course in the catalogue the server runs (its code is 'GEOL 101' in the 120-credit catalogue). */
export function firstClassCourse(opts = { credits120: true }) {
  return courseById(FIRST_CLASS_COURSE_ID, opts) || null;
}
