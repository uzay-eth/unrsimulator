// Plain-English text for every ECON error code the server sends (docs/designs/econ-books-market.md section 9).
import { DEFAULT_CREDITS_120, courseById, departmentById, DECLARE_MIN_LEVEL } from '../../shared/academics.js';
import { itemById, COUNTER, BOOKS_PER_COURSE, BOOK_SELL_HINT, COURSE_BOOK_REASONS, MAX_ENROLLED, courseBookRefusalText, courseOfBook, noCourseText } from '../../shared/econ.js';
import { moneyName } from './money.js';

// a number from a server frame, never a throw (an object such as { valueOf: 1, toString: 1 } reads as NaN)
const num = (v) => (v !== null && (typeof v === 'object' || typeof v === 'function' || typeof v === 'symbol') ? NaN : Number(v));

export const ERROR_TEXT = Object.freeze({
  // v3 D7: names no screen and no NPC (the Level-5 choice moves to an Academic Advisor, CLASS PR 1)
  needs_major: `Declare your major first (from Level ${DECLARE_MIN_LEVEL}).`,
  not_enrolled: 'Enrol in this course first.',
  prereq_required: 'Finish the course before this one first.',
  load_full: 'You already have 4 courses. Drop one to enrol in another.',
  not_at_place: 'Walk to the task place first.',
  task_too_soon: 'One study task at a time: the next one opens in a few seconds.',
  must_walk: 'Walk there on foot: not on the broom, and not right after a teleport.',
  too_soon_at_place: 'Stay at the place for a moment, then press Next again.',
  bag_full: 'Your inventory is full. Make room, or press Sort.',
  pending_full: 'Pending is full. Move its items into your inventory first.',
  no_use: 'You cannot use that right now.',
  not_tradeable: 'This item cannot be traded.',
  bound: 'This item is bound to you: it cannot be sold.',
  worn: 'Take it off first.',
  signed_in_only: 'Sign in to do that.',
  level_required: `Reach Level ${DECLARE_MIN_LEVEL} first.`,
  not_enough_silver: `Not enough ${moneyName}.`,
  lesson_active: 'Finish or leave the running lesson first.',
  needs_pass: 'Read a Skill Book of this department first.',
  rate: 'Too fast. Wait a moment, then try again.',
  internal: 'Something went wrong on the server. Try again in a moment.',
  // a Visitor (main's tier, #356): with open sign-up a student need not have a UNR address, so no "UNR" here
  visitor: 'Courses, study tasks, Book Chests and Skill Books are for students, not visitors.',
  page_max: 'You already have every inventory page there is.',
  silver_cap: `You hold the most ${moneyName} allowed. Spend some first.`,
  retired: 'Still loading your save, try again in a moment.',
  bad_args: 'The server did not understand that request. Reopen the window and try again.',
  bad_slot: 'That inventory space does not exist. Pick another one.',
  no_item: 'That item is not in your inventory any more.',
  no_task: 'That study task is already done. Pick another one from the list.',
  not_in_rack: 'The campus store does not sell that this week.',
  course_already_completed: 'You already completed that course.',
  dept_enrolled: 'You already have a course in this department. Drop it before enrolling in another.',
  // the bookstore counter's limit (spec 9: with `left`); the counter may name the day, a study task never does
  daily_cap: `The counter takes ${COUNTER?.dailyBooks ?? 6} books a day. Come back tomorrow.`,
  // spec 9: the same req was done more than 7 days ago; nothing happened. The sentence is spec 9's own
  stale_req: 'That was already done earlier, so nothing changed.',
  // reading a Skill Book for a course (the books rule)
  no_course: 'There is no course to read this book for. Sell it at the bookstore counter in the Joe.',
  not_target: 'That course cannot take this book now. Open the book again to pick a course.',
  course_full: `That course already has ${BOOKS_PER_COURSE} books read.`,
  not_readable: `You cannot read this Skill Book now. ${BOOK_SELL_HINT}`,
  lessons_done: 'Lessons done. Read Skill Books to finish the course.',
  // PROF_ERRANDS: a bound quest parcel is destroyed only by finishing or abandoning its errand (server refuses otherwise)
  quest_item: 'Carry this parcel to its destination, or abandon the errand with the professor first.',
  // QUAD_FUN: Quad attractions (Claw Machine, Food Truck, Busker)
  claw_cap: 'You reached today\'s Claw Machine limit (10 plays). Come back tomorrow!',
  tip_cap: 'You reached today\'s Busker tip limit. Thank you for supporting Quad music!',
  not_at_quadfun: 'Walk closer on foot to this Quad attraction first.',
  quadfun_off: 'Quad attractions are closed right now. Try again in a moment.',
});

const NO_USE_REASON = Object.freeze({
  not_enrolled: 'Enrol in a course of this department first.',
  grandfathered: 'Your course of this department does not need this book.',
  no_sessions_left: 'Your course of this department does not need more books.',
  enough_passes: 'You already have enough of these books for your course.',
  book_gate: 'Skill Books cannot be read for a course right now.',
  not_book: 'Only Skill Books can be read.',
  not_container: 'Only chests and boxes can be opened.',
  not_wear: 'Only clothes can be worn.',
  unr_only: 'Verify a @unr.edu email to use UNR exclusive items.',
  unknown: 'That item cannot be used.',
});
export { NO_USE_REASON };

/** A declared player's plan is full and has no course of this department: the Read dialog's and no_course's text. */
export function planFullText(deptId) {
  const d = departmentById(deptId);
  return `Your plan is full (${MAX_ENROLLED} courses): drop one to read ${d ? d.name : 'these'} books.`;
}

/** Department of an error, from whatever the server or YEAR attached to it. */
function deptOf(ctx) {
  const d = departmentById(ctx?.deptId) || departmentById(ctx?.dept);
  if (d) return d;
  const c120 = ctx && 'credits120' in ctx ? ctx.credits120 === true : DEFAULT_CREDITS_120;
  const c = courseById(ctx?.courseId, { credits120: c120 });
  if (c) return departmentById(c.deptId);
  const it = itemById(ctx?.kind);
  return it?.deptId ? departmentById(it.deptId) : null;
}

// A part loaded later (the market chunk, src/econ/market-errors.js) adds the texts of its own codes and actions here,
// so a build without it carries none of them. fn(code, ctx) returns a sentence, or null to leave the code to this file.
const extensions = [];
export function addErrorText(fn) {
  extensions.push(fn);
  return () => { const i = extensions.indexOf(fn); if (i >= 0) extensions.splice(i, 1); };
}

/** Text for `code`; ctx may carry deptId / courseId / kind / reason / need from the result or YEAR error. */
export function errorText(code, ctx = {}) {
  for (const fn of extensions) {
    const t = fn(code, ctx);
    if (t) return t;
  }
  const dept = deptOf(ctx);
  switch (code) {
    case 'needs_pass':
      return dept ? `Read a ${dept.short} Skill Book first.` : ERROR_TEXT.needs_pass;
    case 'not_enrolled': {
      const c120 = ctx && 'credits120' in ctx ? ctx.credits120 === true : DEFAULT_CREDITS_120;
      const c = courseById(ctx?.courseId, { credits120: c120 });
      const tag = c120 && c?.code ? c.code : `${dept ? dept.short + ' ' : ''}${c?.tier ?? ''}`.trim();
      return c ? `Enrol in ${tag} (${c.title}) first.` : ERROR_TEXT.not_enrolled;
    }
    case 'prereq_required': {
      const c120 = ctx && 'credits120' in ctx ? ctx.credits120 === true : DEFAULT_CREDITS_120;
      const c = courseById(ctx?.courseId, { credits120: c120 });
      const pre = c?.prereq ? courseById(c.prereq, { credits120: c120 }) : null;
      const tag = c120 && pre?.code ? pre.code : `${departmentById(pre?.deptId)?.short || ''} ${pre?.tier ?? ''}`.trim();
      return pre ? `Finish ${tag} (${pre.title}) first.`.replace('  ', ' ') : ERROR_TEXT.prereq_required;
    }
    case 'dept_enrolled':
      return dept ? `You already have a ${dept.short} course. Drop it before enrolling in another ${dept.short} course.` : ERROR_TEXT.dept_enrolled;
    case 'not_at_place':
      return typeof ctx?.place === 'string' && ctx.place ? `Walk to ${ctx.place.slice(0, 120)} first.` : ERROR_TEXT.not_at_place;
    case 'task_too_soon': {
      const s = Math.ceil(num(ctx?.retryMs) / 1000);
      return Number.isFinite(s) && s > 0 ? `One study task at a time: the next one opens in ${s} s.` : ERROR_TEXT.task_too_soon;
    }
    case 'daily_cap': {
      const left = num(ctx?.left);
      if (!Number.isInteger(left) || left < 0) return ERROR_TEXT.daily_cap;
      const cap = COUNTER?.dailyBooks ?? 6;
      return left === 0 ? ERROR_TEXT.daily_cap : `The counter takes ${cap} books a day; ${left} left today.`;
    }
    case 'level_required':
      return Number.isInteger(ctx?.need) ? `Reach Level ${ctx.need} first.` : ERROR_TEXT.level_required;
    case 'no_use':
      return NO_USE_REASON[ctx?.reason] || ERROR_TEXT.no_use;
    case 'no_course':
      if (ctx?.full === true) return dept ? planFullText(dept.id) : `Your plan is full (${MAX_ENROLLED} courses): drop one to read this book.`;
      return dept ? noCourseText(dept.id) : ERROR_TEXT.no_course;
    case 'not_readable': {
      // a course book read for its own course was refused: the reason in words, then where the book can go (a bound one
      // cannot be sold, so it says that instead)
      const courseId = typeof ctx?.courseId === 'string' ? ctx.courseId : courseOfBook(ctx?.kind);
      const reason = COURSE_BOOK_REASONS.includes(ctx?.reason) ? ctx.reason : null;
      if (!courseId || !courseOfBook(`book.${courseId}`)) return ERROR_TEXT.not_readable;
      const text = courseBookRefusalText(reason, courseId);
      return ctx?.meta?.bound === true ? text.replace(BOOK_SELL_HINT, 'Bound to you: it cannot be sold.') : text;
    }
    case 'not_target':
    case 'course_full': {
      const c120 = ctx && 'credits120' in ctx ? ctx.credits120 === true : DEFAULT_CREDITS_120;
      const c = courseById(ctx?.courseId, { credits120: c120 });
      if (!c) return ERROR_TEXT[code];
      const tag = c120 && c.code ? c.code : `${departmentById(c.deptId)?.short || ''} ${c.tier}`.trim();
      return code === 'course_full'
        ? `${tag} already has ${BOOKS_PER_COURSE} books read.`
        : `${tag} cannot take this book now. Open the book again to pick a course.`;
    }
    default:
      return ERROR_TEXT[code] || ERROR_TEXT.internal;
  }
}
