// FIRST_CLASS screens (docs/designs/first-class.md): the text the course list, the Character page, the building banner
// and the Skill Book bars show for the guided first class. Pure: no DOM, no Node APIs, so node --test drives it.
//
// Every builder takes `cfg`, the parsed year_cfg.firstClass (shared/first-class.js parseFirstClassCfg). With cfg null
// (the switch off) each one returns exactly today's string, so a caller can use it on both sides of the switch.
import { BOOKS_PER_COURSE, COURSE_CREDITS, DECLARE_MIN_LEVEL, GRADUATION_CREDITS, courseById } from '../../shared/academics.js';
import { nextCredits, nextCreditsText } from '../../shared/first-class.js';

/** The building of the first class, in the words of the toast and the quest. */
export const FIRST_CLASS_BUILDING = 'Laxalt Mineral Engineering';
export const GO_FIRST_CLASS = 'Go to my first class';
export const GO_NEXT_CLASS = 'Go to my next class';
export const GO_CLASS_TOAST = `Follow the marker to ${FIRST_CLASS_BUILDING}.`;

const has = (completed, id) => (completed instanceof Set ? completed.has(id) : Array.isArray(completed) && completed.includes(id));

/** Is the first-class course passed? false while the switch is off. */
export function firstClassPassed(cfg, completed) {
  return !!cfg && has(completed, cfg.courseId);
}

/** The first-class course's name in the catalogue the server runs: its code ('GEOL 101'), else its title. */
export function firstClassLabel(cfg, { credits120 = true } = {}) {
  if (!cfg) return '';
  const c = courseById(cfg.courseId, { credits120 }) || courseById(cfg.courseId, { credits120: !credits120 });
  return c?.code || c?.title || cfg.courseId;
}

/**
 * Skill Books that pass `courseId` on this client: the first-class course's own number while the switch is on, every
 * other course the server's `per` (econ_state.booksPerCourse), else BOOKS_PER_COURSE.
 */
export function booksNeed(courseId, cfg, per) {
  if (cfg && courseId === cfg.courseId && Number.isInteger(cfg.books) && cfg.books > 0) return cfg.books;
  return Number.isInteger(per) && per > 0 ? per : BOOKS_PER_COURSE;
}

/**
 * The gold button at the top of the course list. null: today's button (or none). Else { label }: the switch is on and
 * the player is a visitor or under the major level.
 */
export function goClassButton({ cfg = null, visitor = false, level = 1, completed = [], minLevel = DECLARE_MIN_LEVEL } = {}) {
  if (!cfg) return null;
  if (!visitor && Number(level) >= minLevel) return null;
  return { label: firstClassPassed(cfg, completed) ? GO_NEXT_CLASS : GO_FIRST_CLASS };
}

/** "GEOL 101, your first class: 3 books read = passed (+3 credits). Every other course: 20 books." */
export function firstClassBooksSentence(cfg, { credits120 = true, per } = {}) {
  if (!cfg) return '';
  return `${firstClassLabel(cfg, { credits120 })}, your first class: ${cfg.books} books read = passed (+${COURSE_CREDITS} credits). Every other course: ${booksNeed('', null, per)} books.`;
}

/** Use the first-class wording? Only with the switch on and the course not passed yet. */
const firstWording = (cfg, completed) => !!cfg && !firstClassPassed(cfg, completed);

/** The course list's books rule (its intro's last sentence) on an ECON build. */
export function booksRuleText({ cfg = null, completed = [], per, credits120 = true } = {}) {
  if (firstWording(cfg, completed)) return `Read Skill Books for your courses. ${firstClassBooksSentence(cfg, { credits120, per })}`;
  return `Read Skill Books for your courses: ${per || 20} books read = course passed (+${COURSE_CREDITS} credits).`;
}

/**
 * The "Next +3 cr" line, or '' (switch off, ECON state not here yet, or no open course). econ: ECON's state
 * (src/econ/client.js normalizeState); the line needs its bar list (`books: true`).
 */
export function nextCreditsLine({ cfg = null, credits120 = true, completed = [], econ = null, declared = false } = {}) {
  if (!cfg || !econ || econ.books !== true) return '';
  const enrolled = Array.isArray(econ.enrol) ? econ.enrol.map((e) => e?.courseId).filter(Boolean) : [];
  return nextCreditsText(nextCredits({ cfg, credits120, completed, progress: econ.progress || null, declared, enrolled }));
}

/**
 * The 120-credit card of an undeclared player: { badge, total }. Off (or no line): today's badge and no total line.
 * On: the badge is the "Next +3 cr" line and the total moves to its own line in the card.
 */
export function progressCardBadge({ credits = 0, next = '' } = {}) {
  const c = Math.max(0, Math.floor(Number(credits) || 0));
  if (!next) return { badge: `${c} / ${GRADUATION_CREDITS} cr`, total: null };
  return { badge: next, total: `${c} / ${GRADUATION_CREDITS} credits` };
}

/** The Character page note for a player with sessions and no credits yet, on an ECON build. */
export function sessionNoteText({ cfg = null, completed = [], per, credits120 = true, sessionXp = 25 } = {}) {
  if (firstWording(cfg, completed)) return `Each class session grants +${sessionXp} XP and Skill Books. ${firstClassBooksSentence(cfg, { credits120, per })}`;
  return `Each class session grants +${sessionXp} XP and Skill Books. Credits (+${COURSE_CREDITS} cr per course) come at ${per || 20} books read for the course.`;
}

/** The Character page note of a declared player below Senior, on an ECON build. */
export function deptNoteText({ cfg = null, completed = [], per, credits120 = true, creditsToNext = 0, nextStanding = '' } = {}) {
  const more = `${creditsToNext} more credit${creditsToNext === 1 ? '' : 's'} to reach ${nextStanding}.`;
  if (firstWording(cfg, completed)) return `${firstClassBooksSentence(cfg, { credits120, per })} Earn ${more}`;
  return `Complete department courses (${per || 20} Skill Books read = +${COURSE_CREDITS} cr each) for ${more}`;
}

/** The Character page note of an undeclared player under the major level, on an ECON build. */
export function undeclaredNoteText({ cfg = null, completed = [], per, credits120 = true, declareMinLevel = DECLARE_MIN_LEVEL } = {}) {
  if (firstWording(cfg, completed)) return `${firstClassBooksSentence(cfg, { credits120, per })} Reach Level ${declareMinLevel} to declare a department.`;
  return `Complete department courses (${per || 20} Skill Books read = +${COURSE_CREDITS} cr once each). Reach Level ${declareMinLevel} to declare a department.`;
}

/** The lesson summary's books sentence (class game) for the course the lesson was for. */
export function lessonPassText({ cfg = null, completed = [], courseId = null, per } = {}) {
  const need = firstWording(cfg, completed) ? booksNeed(courseId, cfg, per || 20) : (per || 20);
  return `Read Skill Books to finish this course: ${need} books read = course passed (+3 credits).`;
}
