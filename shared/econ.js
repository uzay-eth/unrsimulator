// Shared economy catalogue, chest rolls, market integer math, and study-task pools.
// Plain data and pure functions. Every random choice takes an injected rng(n) → integer in [0, n).
// No Math.random. Money amounts are integers (Wolf Bucks; internal keys keep the name `silver`).
import { BASE_COURSES, BOOKS_PER_COURSE, COURSE_CREDITS, DEPARTMENTS, DEPARTMENT_IDS, COURSES, EXPANDED_COURSES, courseById, departmentById, renoDayKey } from './academics.js';
import { SEASON_WEAR } from './econ-season.js'; // WARDROBE: the seasonal pieces (their own file, one line here)
import { UNR_CHEST, UNR_CHEST_ID, UNR_WEAR, rollUnrChest } from './econ-unr.js'; // UNR Verification Chest + bound varsity set
import { PET_ITEMS } from './pets.js'; // PETS: companion pet seals (docs/designs/pets.md)
import { ERRAND_ITEMS } from './econ-errands.js'; // PROF_ERRANDS: bound quest parcels carried in the Bag
import { CLAW_ITEMS } from './quadfun.js'; // QUAD_FUN: bound claw keepsakes (docs/designs/quad-attractions.md)
import { GOLEM_WEAR } from './golem.js'; // SNOW GOLEM: the two event-only wear drops (docs/designs/snow-golem.md)

export { UNR_CHEST, UNR_CHEST_ID, UNR_WEAR, rollUnrChest };

// COURSES / DEPARTMENTS are the academic catalogue skill books sit on. Every course has its own Skill Book
// (`book.<courseId>`, read only for that course); the older department books (`book.<deptId>`) stay valid as a wildcard
// for any readable course of their department and no longer drop. Every count here comes from the catalogue (spec D6).

/** Owner's working answers. Change a decision here and nowhere else. */
export const OWNER_ANSWERS = Object.freeze({
  marketForm: 'board',
  marketPlace: 'Joe Crowley Student Union',
  bookGrain: 'department',
  declareAt: 'building',
  declareCardClosable: false,
  electives: 'later',
  creatorOptionsFree: true,
  moneyName: 'Wolf Bucks',
  moneyShort: 'WB',
  tradeWindow: false,
  tier1FreeBeforeDeclare: true,
});

export const MONEY_NAME = OWNER_ANSWERS.moneyName;
/** Short label for places where the full name does not fit. */
export const MONEY_SHORT = OWNER_ANSWERS.moneyShort;

export const BAG_COLS = 5;
export const BAG_ROWS = 9;
export const SLOTS_PER_PAGE = 45;
export const MAX_PAGES = 3;
/** Index is the page number minus 1. Page 1 is free. */
export const PAGE_PRICES = Object.freeze([0, 2000, 6000]);
export const PENDING_SOFT_CAP = 10;
export const MAX_ENROLLED = 4;
/** Open study tasks a declared, enrolled holder always has (spec D1: claiming one refills it at once). */
export const OPEN_TASKS = 3;
/** @deprecated v2 name of OPEN_TASKS (tasks no longer reset per Reno day); kept until the client rebases. */
export const DAILY_TASKS = OPEN_TASKS;
export const TASK_DWELL_MS = 3000;
/** Anti-script gap between two task claims of one holder (spec D1). */
export const TASK_MIN_GAP_MS = 20000;
/** Task claims per Reno day that also pay TASK_REWARD.silver and .xp; every claim pays the chest (spec D2). */
export const TASK_BONUS_PER_DAY = 3;
export const TASK_REWARD = Object.freeze({ chests: 1, silver: 25, xp: 20 });
/**
 * @deprecated The session Book Chest is gone: a counted lesson gives LESSON_BOOKS instead. Kept for older callers; the
 * server grants no session chest.
 */
export const SESSION_CHEST = Object.freeze({ chests: 1 });
/** Bound Skill Books of the lesson's own course that every counted lesson gives (any holder, declared or not). */
export const LESSON_BOOKS = 3;
/** The rule in one sentence, shown wherever books appear. */
export const BOOK_LOOP_TEXT = `Get Skill Books for your courses from lessons, study tasks and Book Chests. Each book counts for its own course: ${BOOKS_PER_COURSE} books read = course passed (+${COURSE_CREDITS} credits). Sell the books you cannot use at the counter or trade them in the Market.`;
export { BOOKS_PER_COURSE };
export const COURSE_REWARD = Object.freeze({ silver: 100, boxes: 1 });
export const STARTER_GRANT = Object.freeze({ chests: 2, silver: 100 });
export const WELCOME_SILVER = 100;
/** The one-time UNR welcome (v1): a signed-in account with chat's pending UNR welcome flag, once per account. */
export const UNR_WELCOME_SILVER = 100;
/** First-10-minutes starter: Wolf Bucks paid once per player on the first NevadaFIT completion ECON sees (ledger
 * kind 'quest_reward', note NEVADAFIT_QUEST_ID). One-time, so it adds nothing to any daily income cap. */
export const NEVADAFIT_STARTER_WB = 30;
/** The quest id (YEAR deed 'q:<id>') whose first completion pays NEVADAFIT_STARTER_WB. */
export const NEVADAFIT_QUEST_ID = 'nevadafit';
export const COUNTER = Object.freeze({ bookPrice: 8, dailyBooks: 6 });
export const MERGE_SILVER_CAP = 1000;
/** Most passes one department can hold: the most sessions any catalogue course requires (spec D6). */
export const PASS_CAP = Math.max(1, ...COURSES.map((c) => Number(c.sessionsRequired) || 0));
/** Department book kinds: exactly the catalogue's departments (spec D6). Course books are counted by COURSE_BOOK_COUNT. */
export const BOOK_KIND_COUNT = DEPARTMENTS.length;
export const MAX_SILVER = 100000000;
export const MARKET = Object.freeze({
  feePercent: 1,
  taxPercent: 8,
  expiryMs: 72 * 3600 * 1000,
  maxOpen: 10,
  maxNewPerDay: 20,
  minLevel: 5,
  accountAgeMs: 48 * 3600 * 1000,
  minOwnTasks: 10,
  medianWindow: 20,
  pageSize: 20,
  /** Most exact item ids one browse may filter on (`kinds`). */
  maxKinds: 60,
});

const BOOK_BAND = Object.freeze({ min: 10, max: 400 });
const WEAR_BAND = Object.freeze({
  common: Object.freeze({ min: 50, max: 1000 }),
  uncommon: Object.freeze({ min: 100, max: 5000 }),
  rare: Object.freeze({ min: 200, max: 20000 }),
});

function bookItem(dept) {
  return Object.freeze({
    id: `book.${dept.id}`,
    name: `${dept.short} Skill Book`,
    category: 'book',
    stack: 50,
    tradeable: true,
    deptId: dept.id,
    band: BOOK_BAND,
  });
}

// One Skill Book per course of every catalogue the server can run: the widest catalogue first, then any base course
// it lacks (today none: the base catalogue's ids are a subset), so a catalogue with more courses needs no change here.
// Named by the course code: "MATH 181 Skill Book".
const BOOK_COURSES = (() => {
  const ids = new Set(EXPANDED_COURSES.map((c) => c.id));
  return [...EXPANDED_COURSES, ...BASE_COURSES.filter((c) => !ids.has(c.id))];
})();

function courseBookItem(course) {
  return Object.freeze({
    id: `book.${course.id}`,
    name: `${course.code || course.title} Skill Book`,
    category: 'book',
    stack: 50,
    tradeable: true,
    courseId: course.id,
    deptId: course.deptId,
    band: BOOK_BAND,
  });
}

function wearItem(id, name, wearSlot, color, rarity, storePrice) {
  const item = {
    id,
    name,
    category: 'wear',
    stack: 1,
    tradeable: true,
    wearSlot,
    color,
    rarity,
    band: WEAR_BAND[rarity],
  };
  if (rarity === 'common') item.storePrice = storePrice;
  return Object.freeze(item);
}

// New clothing colours. None of these are in the character creator's top/bottom/shoes arrays.
const WEAR_SPECS = [
  ['wear.top.sierra-dusk', 'Sierra Dusk Hoodie', 'top', 0xc46a3a, 'common', 120],
  ['wear.top.truckee-flannel', 'Truckee Flannel', 'top', 0x6b3a2a, 'common', 180],
  ['wear.top.basin-fleece', 'Basin Fleece', 'top', 0x8e6b4a, 'common', 220],
  ['wear.top.alta-meadow', 'Alta Meadow Tee', 'top', 0x3d8c6e, 'common', 260],
  ['wear.top.desert-wash', 'Desert Wash Cardigan', 'top', 0xb85c6a, 'uncommon'],
  ['wear.top.peavine-ridge', 'Peavine Ridge Jacket', 'top', 0x3a6ea5, 'uncommon'],
  ['wear.top.carson-night', 'Carson Night Pullover', 'top', 0x1a2744, 'uncommon'],
  ['wear.top.tahoe-ember', 'Tahoe Ember Coat', 'top', 0xe07a4a, 'rare'],
  ['wear.bottom.truckee-joggers', 'Truckee River Joggers', 'bottom', 0x1f4d6e, 'common', 140],
  ['wear.bottom.sage-valley', 'Sage Valley Trousers', 'bottom', 0x6e8f62, 'common', 200],
  ['wear.bottom.washoe-denim', 'Washoe Denim', 'bottom', 0x3e5278, 'common', 300],
  ['wear.bottom.high-desert', 'High Desert Chinos', 'bottom', 0xc4a36a, 'uncommon'],
  ['wear.bottom.manzanita-trail', 'Manzanita Trail Pants', 'bottom', 0x4a2e3d, 'rare'],
  ['wear.shoes.sagebrush', 'Sagebrush Sneakers', 'shoes', 0xc4b49a, 'common', 160],
  ['wear.shoes.boardwalk', 'Boardwalk Loafers', 'shoes', 0x5c3d2e, 'common', 240],
  ['wear.shoes.riverstone', 'Riverstone Boots', 'shoes', 0x6a7078, 'common', 280],
  ['wear.shoes.pinecrest', 'Pinecrest Hikers', 'shoes', 0x2e5a48, 'uncommon'],
  ['wear.shoes.comstock', 'Comstock Oxfords', 'shoes', 0x8b2e3a, 'rare'],
];

export const ITEMS = Object.freeze([
  Object.freeze({
    id: 'chest.book',
    name: 'Book Chest',
    category: 'chest',
    stack: 20,
    tradeable: false,
  }),
  UNR_CHEST,
  Object.freeze({
    id: 'box.wear',
    name: 'Clothing Box',
    category: 'box',
    stack: 20,
    tradeable: false,
  }),
  ...DEPARTMENTS.map(bookItem),
  ...BOOK_COURSES.map(courseBookItem),
  ...WEAR_SPECS.map((spec) => wearItem(...spec)),
  ...SEASON_WEAR, // WARDROBE: rarity 'seasonal', so in no box, chest or rack pool
  ...UNR_WEAR,    // UNR exclusive: rarity 'exclusive', bound, in no box, chest, rack or stall pool
  ...PET_ITEMS,   // PETS: companion pet seals (category 'pet', stack 1)
  ...ERRAND_ITEMS, // PROF_ERRANDS: category 'quest', bound, stack 1, in no chest/box/rack/market pool
  ...CLAW_ITEMS,  // QUAD_FUN: rarity 'keepsake', bound, untradeable, in no box, chest, rack or market pool
  ...GOLEM_WEAR,  // SNOW GOLEM: rarity 'rare' but eventOnly, so in no box, chest, rack or stall pool
]);

const ITEM_MAP = new Map(ITEMS.map((item) => [item.id, item]));
const WEAR_ITEMS = Object.freeze(ITEMS.filter((item) => item.category === 'wear'));
// The draw pools of boxes, chests and the rack: never an event-only piece (the Golem's drops keep their rarity and band).
const POOL_WEAR = WEAR_ITEMS.filter((item) => !item.eventOnly);
const WEAR_BY_RARITY = Object.freeze({
  common: Object.freeze(POOL_WEAR.filter((item) => item.rarity === 'common')),
  uncommon: Object.freeze(POOL_WEAR.filter((item) => item.rarity === 'uncommon')),
  rare: Object.freeze(POOL_WEAR.filter((item) => item.rarity === 'rare')),
});

export function itemById(id) {
  return typeof id === 'string' ? ITEM_MAP.get(id) || null : null;
}

export function isItemId(id) {
  return typeof id === 'string' && ITEM_MAP.has(id);
}

/** The department book of `deptId` (a wildcard for that department's courses), or null. Never a course book. */
export function bookIdFor(deptId) {
  if (typeof deptId !== 'string' || !DEPARTMENT_IDS.includes(deptId)) return null;
  const id = `book.${deptId}`;
  return ITEM_MAP.has(id) ? id : null;
}

/** Course Skill Books, one per course of every catalogue (the widest first), in catalogue order. */
export const COURSE_BOOK_ITEMS = Object.freeze(ITEMS.filter((item) => item.category === 'book' && typeof item.courseId === 'string'));
export const COURSE_BOOK_COUNT = COURSE_BOOK_ITEMS.length;
const COURSE_BOOK_BY_COURSE = new Map(COURSE_BOOK_ITEMS.map((item) => [item.courseId, item]));

/** The Skill Book of course `courseId` (`book.<courseId>`), or null for an unknown course. */
export function courseBookId(courseId) {
  if (typeof courseId !== 'string') return null;
  return COURSE_BOOK_BY_COURSE.get(courseId)?.id || null;
}

/** True for a course Skill Book (`book.<courseId>`); false for a department book and anything else. */
export function isCourseBook(id) {
  const item = itemById(id);
  return !!item && item.category === 'book' && typeof item.courseId === 'string';
}

/** True for a department Skill Book (`book.<deptId>`, the wildcard). */
export function isDeptBook(id) {
  const item = itemById(id);
  return !!item && item.category === 'book' && typeof item.courseId !== 'string';
}

/** The course a course Skill Book counts for, or null (a department book, an unknown id). */
export function courseOfBook(id) {
  const item = itemById(id);
  return item && item.category === 'book' && typeof item.courseId === 'string' ? item.courseId : null;
}

export function stackSize(id) {
  const item = itemById(id);
  return item ? item.stack : 0;
}

export function isTradeable(id) {
  const item = itemById(id);
  return item ? item.tradeable === true : false;
}

export function bandFor(id) {
  const item = itemById(id);
  if (!item || item.tradeable !== true || !item.band) return null;
  return item.band;
}

/** Wear catalogue, optionally filtered to one rarity. Order is catalogue order. */
export function wearItems(rarity) {
  if (rarity == null) return WEAR_ITEMS;
  return WEAR_BY_RARITY[rarity] || [];
}

/** Books per Book Chest: 2, 3 or 4 at 30/40/30 (mean 3.0). */
export const BOOK_COUNT_WEIGHTS = Object.freeze([
  Object.freeze([2, 30]),
  Object.freeze([3, 40]),
  Object.freeze([4, 30]),
]);
/** Share of a chest's picks drawn from the need list (per mille). */
export const NEED_SHARE_PERMILLE = 800;
export const CLOTHING_BONUS = Object.freeze({ rarePer10000: 50, uncommonPer10000: 400 });
export const BOX_RARITY_WEIGHTS = Object.freeze([
  Object.freeze(['common', 70]),
  Object.freeze(['uncommon', 25]),
  Object.freeze(['rare', 5]),
]);

/** pairs are [value, weight>0]. One call to rng(totalWeight). */
export function weightedPick(rng, pairs) {
  let total = 0;
  for (let i = 0; i < pairs.length; i++) {
    const weight = pairs[i][1];
    if (!(weight > 0)) throw new Error('weightedPick weight must be > 0');
    total += weight;
  }
  if (!(total > 0)) throw new Error('weightedPick needs weights');
  let roll = rng(total);
  for (let i = 0; i < pairs.length; i++) {
    const weight = pairs[i][1];
    if (roll < weight) return pairs[i][0];
    roll -= weight;
  }
  return pairs[pairs.length - 1][0];
}

function asCount(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.floor(n);
}

function heldCount(map, deptId) {
  if (!map || typeof map !== 'object') return 0;
  return asCount(map[deptId]);
}

/**
 * @deprecated The class-pass need rule (the dormant book gate); the server uses bookNeed().
 * Need weights are sessions still short of passes and books, per department.
 * Pity fires when the holder has nothing they can use for a course they could attend now.
 * `enrolled[].attendable` is the server's answer from YEAR's read-only start check (spec D4); ECON keeps no copy of
 * YEAR's day or limit rules. A course without the field (YEAR could not answer) counts as attendable.
 * @returns {{ need: Record<string, number>, pity: Record<string, number> | null }}
 */
export function computeNeed({ enrolled, passes, books } = {}) {
  const courses = Array.isArray(enrolled) ? enrolled : [];

  const leftByDept = new Map();
  const open = [];
  const attendable = [];
  for (const course of courses) {
    if (!course || course.grandfathered) continue;
    if (typeof course.deptId !== 'string' || !course.deptId) continue;
    const left = asCount(course.sessionsLeft);
    if (left <= 0) continue;
    leftByDept.set(course.deptId, (leftByDept.get(course.deptId) || 0) + left);
    open.push({ deptId: course.deptId, left });
    if (course.attendable !== false) attendable.push({ deptId: course.deptId, left });
  }

  const need = {};
  for (const [deptId, left] of leftByDept) {
    const weight = left - heldCount(passes, deptId) - heldCount(books, deptId);
    if (weight > 0) need[deptId] = weight;
  }

  const supplied = (deptId) => heldCount(passes, deptId) + heldCount(books, deptId) > 0;
  let pity = null;
  const fillPity = (rows) => {
    const weights = {};
    for (const row of rows) weights[row.deptId] = (weights[row.deptId] || 0) + row.left;
    return weights;
  };
  if (attendable.length > 0) {
    if (!attendable.some((row) => supplied(row.deptId))) pity = fillPity(attendable);
  } else if (open.length > 0 && !open.some((row) => supplied(row.deptId))) {
    pity = fillPity(open);
  }
  return { need, pity };
}

/**
 * Need and pity for the books-pass-courses rule. `courses` are the holder's read targets ({ deptId, books }: books read
 * for that course); `books` is {deptId: held}. A department's room is BOOKS_PER_COURSE minus the most-read target of
 * it that still has room (a department with several targets counts once). A department's pull is
 * max(room, BOOKS_PER_COURSE + 1 − room): a fresh course and a nearly finished one weigh the most, so the last few books
 * of a course are not drowned out by newer courses. Need weight = pull − books of the department held, and 0 once the
 * books held cover the room. Pity: when no department with room has a book held, the first pick comes from those
 * departments (weight = pull).
 * @returns {{ need: Record<string, number>, pity: Record<string, number> | null }}
 */
export function bookNeed({ courses, books } = {}) {
  const roomByDept = new Map();
  for (const c of Array.isArray(courses) ? courses : []) {
    if (!c || typeof c.deptId !== 'string' || !c.deptId) continue;
    const room = BOOKS_PER_COURSE - Math.min(BOOKS_PER_COURSE, asCount(c.books));
    if (room <= 0) continue;
    const prev = roomByDept.get(c.deptId);
    if (prev === undefined || room < prev) roomByDept.set(c.deptId, room);
  }
  const pull = (room) => Math.max(room, BOOKS_PER_COURSE + 1 - room);
  const need = {};
  for (const [deptId, room] of roomByDept) {
    const held = heldCount(books, deptId);
    if (held < room) need[deptId] = pull(room) - held;
  }
  let pity = null;
  if (roomByDept.size > 0 && ![...roomByDept.keys()].some((d) => heldCount(books, d) > 0)) {
    pity = {};
    for (const [deptId, room] of roomByDept) pity[deptId] = pull(room);
  }
  return { need, pity };
}

/**
 * The courses a Skill Book of `deptId` can be read for, in default-pick order (most books read, then lowest tier, then
 * course id). `list` is the department's catalogue (coursesForDepartment with the server's catalogue switch);
 * `completed` the finished course ids; `progress` {courseId: books read}. Declared holders read only for an enrolled
 * course (`enrolled`: course ids); undeclared holders for any unlocked course of the department (unfinished, its
 * prerequisite finished). Each entry: { courseId, tier, books, full } (full: BOOKS_PER_COURSE reached).
 */
export function bookTargets({ list, declared, enrolled, completed, progress } = {}) {
  const done = completed instanceof Set ? completed : new Set(Array.isArray(completed) ? completed : []);
  const enrolledSet = new Set(Array.isArray(enrolled) ? enrolled : []);
  const out = [];
  for (const c of Array.isArray(list) ? list : []) {
    if (!c || done.has(c.id)) continue;
    if (c.prereq && !done.has(c.prereq)) continue;
    if (declared && !enrolledSet.has(c.id)) continue;
    const books = Math.min(BOOKS_PER_COURSE, asCount(progress?.[c.id]));
    out.push({ courseId: c.id, tier: Number(c.tier) || 0, books, full: books >= BOOKS_PER_COURSE });
  }
  out.sort((a, b) => b.books - a.books || a.tier - b.tier || (a.courseId < b.courseId ? -1 : a.courseId > b.courseId ? 1 : 0));
  return out;
}

/** The server's default target among bookTargets() entries: the first that is not full, or null. */
export function defaultBookTarget(targets) {
  return (Array.isArray(targets) ? targets : []).find((t) => t && !t.full) || null;
}

/** The answer text for a book with no course to read it for (`no_course`). */
export function noCourseText(deptId) {
  const dept = departmentById(deptId);
  const name = dept ? dept.name : 'matching';
  return `Enrol in a ${name} course to read this, or sell it at the bookstore counter in the Joe.`;
}

// ---- course Skill Books: reading, refusals, texts ----

/** Where to take a book that cannot be read now. */
export const BOOK_SELL_HINT = 'Sell it at the counter or trade it in the Market.';

/**
 * Why a course Skill Book cannot be read now (econ_result { ok:false, code:'not_readable', reason, courseId, kind }):
 * - passed: the course is passed already;
 * - prereq: its prerequisite is not passed yet;
 * - not_on_plan: a declared holder without the course on the plan (and room to add it);
 * - plan_full: a declared holder without the course on the plan, and the plan holds MAX_ENROLLED courses;
 * - not_offered: the course is not in the catalogue the server runs.
 */
export const COURSE_BOOK_REASONS = Object.freeze(['passed', 'prereq', 'not_on_plan', 'plan_full', 'not_offered']);

function courseCode(courseId) {
  const c = courseById(courseId, { credits120: true });
  return c ? c.code : 'this course';
}

/**
 * Why a course Skill Book cannot be read, pure. `course` is the course in the server's catalogue (null: not offered);
 * `completed` the passed course ids; `declared`; `enrolled` the plan's course ids; `load` the courses counting toward
 * MAX_ENROLLED (default: enrolled.length). -> reason (COURSE_BOOK_REASONS) or null when it can be read. A read never enrols: a course off the plan stays off it.
 */
export function courseBookRefusal({ course, completed, declared, enrolled, load } = {}) {
  if (!course || typeof course.id !== 'string') return 'not_offered';
  const done = completed instanceof Set ? completed : new Set(Array.isArray(completed) ? completed : []);
  if (done.has(course.id)) return 'passed';
  if (course.prereq && !done.has(course.prereq)) return 'prereq';
  if (declared) {
    const plan = Array.isArray(enrolled) ? enrolled : [];
    const used = Number.isFinite(load) ? load : plan.length;
    if (!plan.includes(course.id)) return used >= MAX_ENROLLED ? 'plan_full' : 'not_on_plan';
  }
  return null;
}

/** The text for a refused course-book read, ending with where to take the book. */
export function courseBookRefusalText(reason, courseId) {
  const code = courseCode(courseId);
  let first;
  switch (reason) {
    case 'passed': first = `You have passed ${code} already.`; break;
    case 'prereq': {
      const c = courseById(courseId, { credits120: true });
      first = c?.prereq ? `Pass ${courseCode(c.prereq)} first to read this.` : `${code} is not open to you yet.`;
      break;
    }
    case 'not_on_plan': first = `${code} is not on your degree plan.`; break;
    case 'plan_full': first = `${code} is not on your degree plan, and your plan is full (${MAX_ENROLLED} courses).`; break;
    case 'not_offered': first = `${code} is not offered this year.`; break;
    default: first = `You cannot read this ${code} Skill Book now.`;
  }
  return `${first} ${BOOK_SELL_HINT}`;
}

// ---- the market place (one entry: the server's on-foot check, the client's marker and hook) ----

/**
 * The Market board: listing and buying need the player on foot within `r` metres of (x, z). Browsing works anywhere;
 * selling to the counter stays at the Joe. The Quad's snowman area in front of Morrill Hall (the snowmen and forts
 * stand at about x 134-146, z 517-530). Move or restyle the spot by changing this entry alone.
 */
export const MARKET_PLACE = Object.freeze({ id: 'quad-market', name: 'Market board', x: 140, z: 524, r: 14 });

/** Is (x, z) at the market place? Pure distance test; the server adds YEAR's on-foot rule. */
export function atMarketPlace(x, z, place = MARKET_PLACE) {
  if (!place || !Number.isFinite(x) || !Number.isFinite(z)) return false;
  return Math.hypot(x - place.x, z - place.z) <= place.r;
}

export const MARKET_PROMPT_TEXT = 'Open the Market';
/** The answer to a list or buy away from the board (codes not_at_place, must_walk, with place: MARKET_PLACE.id). */
export const MARKET_AWAY_TEXT = 'Walk to the Market board on the Quad to list or buy. You can browse from anywhere.';

/**
 * The browse filter `kinds`: absent or null for no filter, otherwise 1..MARKET.maxKinds distinct exact ids of
 * tradeable items (the client resolves typed text to ids; no free text reaches the server).
 */
export function validMarketKinds(kinds) {
  if (kinds === undefined || kinds === null) return true;
  if (!Array.isArray(kinds) || kinds.length < 1 || kinds.length > MARKET.maxKinds) return false;
  const seen = new Set();
  for (const k of kinds) {
    if (typeof k !== 'string' || seen.has(k) || itemById(k)?.tradeable !== true) return false;
    seen.add(k);
  }
  return true;
}

// ---- Book Chests: course books, weighted toward the holder's courses ----

/**
 * Per mille of a chest's picks per bucket: the holder's on-course set, other courses of the major's department, any
 * course of the active catalogue. An empty bucket falls through to the next.
 */
export const CHEST_BUCKETS = Object.freeze({ onCourse: 800, major: 130, any: 70 });

/**
 * A chest's buckets for one holder, pure. `catalogue` the server's course list; `declared`, `majorDeptId`;
 * `enrolled` the plan's course ids; `completed` passed ids; `progress` {courseId: books read}; `held` {itemKind: qty}.
 * - onCourse [[courseId, weight]]: declared: enrolled readable courses with room; undeclared: unlocked unfinished
 *   courses with books read, or every unlocked unfinished course when none has. Weight max(room, 21 - room) minus
 *   that course's books held; a course whose held books cover its room drops out.
 * - major [courseId]: the major department's other courses (declared only).
 * - any [courseId]: every course of the catalogue.
 * - pity: the on-course set is not empty and nothing held can be read for it (no course book of those courses, no
 *   department book of their departments): the chest's first pick is on-course.
 */
export function courseChestPlan({ catalogue, declared, majorDeptId, enrolled, completed, progress, held } = {}) {
  const list = (Array.isArray(catalogue) ? catalogue : []).filter((c) => c && typeof c.id === 'string');
  const done = completed instanceof Set ? completed : new Set(Array.isArray(completed) ? completed : []);
  const plan = new Set(Array.isArray(enrolled) ? enrolled : []);
  const readOf = (id) => Math.min(BOOKS_PER_COURSE, asCount(progress?.[id]));
  const heldOf = (kind) => (held && typeof held === 'object' && kind ? asCount(held[kind]) : 0);
  const open = list.filter((c) => !done.has(c.id) && (!c.prereq || done.has(c.prereq)) && readOf(c.id) < BOOKS_PER_COURSE);
  let set;
  if (declared) set = open.filter((c) => plan.has(c.id));
  else {
    const started = open.filter((c) => readOf(c.id) > 0);
    set = started.length ? started : open;
  }
  const pull = (room) => Math.max(room, BOOKS_PER_COURSE + 1 - room);
  const onCourse = [];
  for (const c of set) {
    const room = BOOKS_PER_COURSE - readOf(c.id);
    const have = heldOf(courseBookId(c.id));
    if (have < room) onCourse.push([c.id, pull(room) - have]);
  }
  const inSet = new Set(set.map((c) => c.id));
  const major = declared && typeof majorDeptId === 'string'
    ? list.filter((c) => c.deptId === majorDeptId && !inSet.has(c.id)).map((c) => c.id)
    : [];
  const any = list.map((c) => c.id);
  const usable = set.some((c) => heldOf(courseBookId(c.id)) > 0 || heldOf(bookIdFor(c.deptId)) > 0);
  return { onCourse, major, any, pity: set.length > 0 && !usable && onCourse.length > 0 };
}

/**
 * One Book Chest under the course-book rule. Aggregated drops [{id, qty}], sorted by id. `plan` from courseChestPlan.
 * Draws: the count (BOOK_COUNT_WEIGHTS); per pick a bucket roll rng(1000) (none for a pity pick) and the pick; then
 * the clothing bonus exactly as rollBookChest draws it.
 */
export function rollCourseChest({ rng, plan, buckets = CHEST_BUCKETS }) {
  const onPairs = (Array.isArray(plan?.onCourse) ? plan.onCourse : [])
    .filter((p) => Array.isArray(p) && courseBookId(p[0]) && typeof p[1] === 'number' && p[1] > 0);
  const major = (Array.isArray(plan?.major) ? plan.major : []).filter((id) => courseBookId(id));
  const any = (Array.isArray(plan?.any) ? plan.any : []).filter((id) => courseBookId(id));
  const count = weightedPick(rng, BOOK_COUNT_WEIGHTS);
  const qtyById = new Map();
  const add = (id, qty) => qtyById.set(id, (qtyById.get(id) || 0) + qty);
  for (let i = 0; i < count; i++) {
    let bucket;
    if (i === 0 && plan?.pity === true && onPairs.length > 0) bucket = 0;
    else {
      const roll = rng(1000);
      bucket = roll < buckets.onCourse ? 0 : roll < buckets.onCourse + buckets.major ? 1 : 2;
    }
    if (bucket === 0 && onPairs.length === 0) bucket = 1;
    if (bucket === 1 && major.length === 0) bucket = 2;
    let courseId;
    if (bucket === 0) courseId = weightedPick(rng, onPairs);
    else if (bucket === 1) courseId = major[rng(major.length)];
    else if (any.length > 0) courseId = any[rng(any.length)];
    else continue;
    add(courseBookId(courseId), 1);
  }
  const roll = rng(10000);
  const rareAt = CLOTHING_BONUS.rarePer10000;
  const uncommonAt = rareAt + CLOTHING_BONUS.uncommonPer10000;
  if (roll < rareAt) {
    const pool = wearItems('rare');
    add(pool[rng(pool.length)].id, 1);
  } else if (roll < uncommonAt) {
    const pool = wearItems('uncommon');
    add(pool[rng(pool.length)].id, 1);
  }
  return sortedDrops(qtyById);
}

function weightPairs(weights) {
  if (!weights || typeof weights !== 'object') return [];
  const pairs = [];
  const seen = new Set();
  for (const deptId of DEPARTMENT_IDS) {
    const weight = weights[deptId];
    if (typeof weight === 'number' && weight > 0) {
      pairs.push([deptId, weight]);
      seen.add(deptId);
    }
  }
  for (const deptId of Object.keys(weights)) {
    if (seen.has(deptId)) continue;
    const weight = weights[deptId];
    if (typeof weight === 'number' && weight > 0) pairs.push([deptId, weight]);
  }
  return pairs;
}

function sortedDrops(qtyById) {
  return [...qtyById.keys()].sort().map((id) => ({ id, qty: qtyById.get(id) }));
}

/** Aggregated drops [{id, qty}], sorted by id. */
export function rollBookChest({ rng, need, pity }) {
  const count = weightedPick(rng, BOOK_COUNT_WEIGHTS);
  const needPairs = weightPairs(need);
  const pityPairs = weightPairs(pity);
  const qtyById = new Map();
  const add = (id, qty) => qtyById.set(id, (qtyById.get(id) || 0) + qty);
  for (let i = 0; i < count; i++) {
    let deptId;
    if (i === 0 && pityPairs.length > 0) deptId = weightedPick(rng, pityPairs);
    else if (needPairs.length > 0 && rng(1000) < NEED_SHARE_PERMILLE) deptId = weightedPick(rng, needPairs);
    else deptId = DEPARTMENT_IDS[rng(DEPARTMENT_IDS.length)];
    add(bookIdFor(deptId), 1);
  }
  const roll = rng(10000);
  const rareAt = CLOTHING_BONUS.rarePer10000;
  const uncommonAt = rareAt + CLOTHING_BONUS.uncommonPer10000;
  if (roll < rareAt) {
    const pool = wearItems('rare');
    add(pool[rng(pool.length)].id, 1);
  } else if (roll < uncommonAt) {
    const pool = wearItems('uncommon');
    add(pool[rng(pool.length)].id, 1);
  }
  return sortedDrops(qtyById);
}

export function rollClothingBox({ rng }) {
  const rarity = weightedPick(rng, BOX_RARITY_WEIGHTS);
  const pool = wearItems(rarity);
  return [{ id: pool[rng(pool.length)].id, qty: 1 }];
}

/** @deprecated The class-pass read rule (the dormant book gate). Books now count for courses (bookTargets). */
export function canRead({ enrolled, grandfathered, sessionsLeft, passes } = {}) {
  if (!enrolled) return { ok: false, reason: 'not_enrolled' };
  if (grandfathered) return { ok: false, reason: 'grandfathered' };
  const left = asCount(sessionsLeft);
  if (left <= 0) return { ok: false, reason: 'no_sessions_left' };
  const held = asCount(passes);
  if (held >= left || held >= PASS_CAP) return { ok: false, reason: 'enough_passes' };
  return { ok: true, reason: null };
}

/** ceil(qty * unit * percent / 100) for non-negative integers, then at least 1. */
function percentCeil(qty, unit, percent) {
  const gross = qty * unit * percent;
  const raw = Math.floor((gross + 99) / 100);
  return Math.max(1, raw);
}

export function listingFee(qty, unit) {
  return percentCeil(qty, unit, MARKET.feePercent);
}

export function salesTax(qty, unit) {
  return percentCeil(qty, unit, MARKET.taxPercent);
}

export function validPrice(id, unit) {
  if (!Number.isInteger(unit)) return false;
  const band = bandFor(id);
  if (!band) return false;
  return unit >= band.min && unit <= band.max;
}

export function sellerNet(qty, unit) {
  return qty * unit - salesTax(qty, unit);
}

function taskEntry(place, text) {
  return Object.freeze({ place, r: 30, text });
}

export const TASK_POOLS = Object.freeze({
  cse: Object.freeze([
    taskEntry('William Pennington Engineering Building', 'Pick up the lab key at William Pennington Engineering Building'),
    taskEntry('Mathewson-IGT Knowledge Center', 'Find the reserve shelf at Mathewson-IGT Knowledge Center'),
    taskEntry('Harry Reid Engineering Laboratory', 'Collect the printout at Harry Reid Engineering Laboratory'),
    taskEntry('Palmer Engineering', 'Ask for the toolbox at Palmer Engineering'),
    taskEntry('Computer Center', 'Return the loaner cable at Computer Center'),
  ]),
  math: Object.freeze([
    taskEntry('Davidson Mathematics and Science Center', 'Borrow a formula sheet at Davidson Mathematics and Science Center'),
    taskEntry('Mathewson-IGT Knowledge Center', 'Copy the problem set at Mathewson-IGT Knowledge Center'),
    taskEntry('Leifson Physics', 'Check the posted hours at Leifson Physics'),
    taskEntry('Schulich Lecture Hall', 'Save a seat note at Schulich Lecture Hall'),
    taskEntry('Ansari Business Building', 'Drop off the worksheet at Ansari Business Building'),
  ]),
  geology: Object.freeze([
    taskEntry('Paul Laxalt Mineral Engineering', 'Sign the field roster at Paul Laxalt Mineral Engineering'),
    taskEntry('Mackay Mines', 'Pick up the field notebook at Mackay Mines'),
    taskEntry('Scrugham Engineering/Mines', 'Leave the sample tray at Scrugham Engineering/Mines'),
    taskEntry('Paul Laxalt Mineral Research', 'Collect the map tube at Paul Laxalt Mineral Research'),
    taskEntry('Manzanita Lake', 'Sketch the shoreline at Manzanita Lake'),
  ]),
  econ: Object.freeze([
    taskEntry('John Tulloch Business Building', 'Grab the case packet at John Tulloch Business Building'),
    taskEntry('Ansari Business Building', 'Turn in the worksheet at Ansari Business Building'),
    taskEntry('Ozmen Center for Entrepreneurship', 'Pick up the pitch sheet at Ozmen Center for Entrepreneurship'),
    taskEntry('Joe Crowley Student Union', 'Meet the study group at Joe Crowley Student Union'),
    taskEntry('Mathewson-IGT Knowledge Center', 'Find the data table at Mathewson-IGT Knowledge Center'),
  ]),
  english: Object.freeze([
    taskEntry('Frandsen Humanities', 'Collect the reading packet at Frandsen Humanities'),
    taskEntry('Mathewson-IGT Knowledge Center', 'Return the poetry folio at Mathewson-IGT Knowledge Center'),
    taskEntry('Morrill Hall', 'Ask for the seminar room at Morrill Hall'),
    taskEntry('Church Fine Arts', 'Pick up the recital program at Church Fine Arts'),
    taskEntry('The Quad', 'Read the posted poem at The Quad'),
  ]),
  nres: Object.freeze([
    taskEntry('Fleischmann Agriculture', 'Collect the soil kit at Fleischmann Agriculture'),
    taskEntry('Fleischmann Agriculture Quad', 'Note the plot markers at Fleischmann Agriculture Quad'),
    taskEntry('Joe Robertson Native Plant Garden', 'Identify one labeled bed at Joe Robertson Native Plant Garden'),
    taskEntry('Manzanita Lake', 'Record the water level at Manzanita Lake'),
    taskEntry('Knudtsen Resource Center', 'Borrow the field guide at Knudtsen Resource Center'),
  ]),
  'ed-studies': Object.freeze([
    taskEntry('William J. Raggio Building', 'Pick up the workshop folder at William J. Raggio Building'),
    taskEntry('Mathewson-IGT Knowledge Center', 'Find the methods shelf at Mathewson-IGT Knowledge Center'),
    taskEntry('Joe Crowley Student Union', 'Join the tutoring table at Joe Crowley Student Union'),
    taskEntry('Edmund J. Cain Hall', 'Collect the observation form at Edmund J. Cain Hall'),
    taskEntry('William N Pennington Student Achievement Center', 'Sign in at William N Pennington Student Achievement Center'),
  ]),
  nursing: Object.freeze([
    taskEntry('William N. Pennington Heath Sciences Education', 'Sign in at William N. Pennington Heath Sciences Education'),
    taskEntry('Orvis Building', 'Pick up the clinic badge at Orvis Building'),
    taskEntry('Savitt Medical Science', 'Collect the lab coat tag at Savitt Medical Science'),
    taskEntry('Manville Health Science', 'Return the chart folder at Manville Health Science'),
    taskEntry('E. L. Wiegand Fitness Center', 'Log the practice hours at E. L. Wiegand Fitness Center'),
  ]),
  journalism: Object.freeze([
    taskEntry('Reynolds School of Journalism', 'Pick up the assignment slip at Reynolds School of Journalism'),
    taskEntry('Joe Crowley Student Union', 'Meet a source at Joe Crowley Student Union'),
    taskEntry('Mathewson-IGT Knowledge Center', 'Find the news archive at Mathewson-IGT Knowledge Center'),
    taskEntry('Lawlor Events Center', 'Collect the press pass at Lawlor Events Center'),
    taskEntry('The Quad', 'Post a flyer on the board at The Quad'),
  ]),
});

/** FNV-1a, unsigned 32-bit. */
export function hash32(str) {
  let hash = 0x811c9dc5;
  const s = String(str);
  for (let i = 0; i < s.length; i++) {
    hash ^= s.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function taskId(deptId, index) {
  return `${deptId}:${index}`;
}

export function taskById(id) {
  if (typeof id !== 'string') return null;
  const cut = id.lastIndexOf(':');
  if (cut <= 0) return null;
  const deptId = id.slice(0, cut);
  const index = Number(id.slice(cut + 1));
  const pool = Object.hasOwn(TASK_POOLS, deptId) ? TASK_POOLS[deptId] : null;
  if (!pool || !Number.isInteger(index) || index < 0 || index >= pool.length) return null;
  const entry = pool[index];
  return {
    taskId: id,
    deptId,
    index,
    place: entry.place,
    r: entry.r,
    text: entry.text,
  };
}

/**
 * New study tasks to bring the open set up to OPEN_TASKS (spec D1). Deterministic from the holder id and the
 * holder's task counter: the k-th new task gets seq = seq + k (seq only goes up, so a taskId never repeats).
 * Departments are drawn round-robin over `deptIds` (the enrolled courses' departments); a new task never uses the
 * place of an open task (nor of one drawn in the same call) while its department's pool still has another place.
 * @param {{ holderId: number, seq: number, deptIds: string[], open?: {place: string}[], count?: number }} args
 * @returns {{ seq: number, defId: string, deptId: string, place: string, r: number, text: string }[]}
 */
export function nextTasks({ holderId, seq, deptIds, open = [], count = OPEN_TASKS } = {}) {
  const base = Number.isSafeInteger(seq) && seq >= 0 ? seq : 0;
  const depts = [];
  for (const id of Array.isArray(deptIds) ? deptIds : []) {
    if (typeof id === 'string' && Object.hasOwn(TASK_POOLS, id) && !depts.includes(id)) depts.push(id);
  }
  const want = Math.max(0, Math.min(OPEN_TASKS, Math.floor(Number(count) || 0)));
  if (!depts.length || !want) return [];
  const usedPlaces = new Set();
  for (const t of Array.isArray(open) ? open : []) if (t && typeof t.place === 'string') usedPlaces.add(t.place);
  const offset = hash32(`${holderId}|dept`);
  const out = [];
  for (let k = 1; k <= want; k++) {
    const n = base + k;
    const deptId = depts[(n + offset) % depts.length];
    const pool = TASK_POOLS[deptId];
    let index = hash32(`${holderId}|${n}`) % pool.length;
    for (let step = 0; step < pool.length; step++) {
      const candidate = (index + step) % pool.length;
      if (!usedPlaces.has(pool[candidate].place)) { index = candidate; break; }
    }
    const entry = pool[index];
    usedPlaces.add(entry.place);
    out.push({ seq: n, defId: taskId(deptId, index), deptId, place: entry.place, r: entry.r, text: entry.text });
  }
  return out;
}

function shiftIsoDay(dayKey, deltaDays) {
  const [year, month, day] = dayKey.split('-').map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day + deltaDays));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** renoDayKey of the Monday on or before the Reno calendar day of `ms`. */
export function renoWeekKey(ms) {
  const dayKey = renoDayKey(ms);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey);
  if (!match) return dayKey;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const sinceMonday = (dow + 6) % 7;
  return sinceMonday === 0 ? dayKey : shiftIsoDay(dayKey, -sinceMonday);
}

/** Three distinct common pieces for the campus store this Reno week. */
export function storeRack(weekKey) {
  const commons = wearItems('common');
  const n = commons.length;
  if (n === 0) return [];
  const start = hash32(String(weekKey)) % n;
  const stride = n === 1 ? 1 : (hash32(`${weekKey}|stride`) % (n - 1)) + 1;
  const chosen = [];
  const used = new Set();
  for (let k = 0; chosen.length < 3 && k < n; k++) {
    const index = (start + k * stride) % n;
    if (used.has(index)) continue;
    used.add(index);
    chosen.push(commons[index]);
  }
  for (let index = 0; chosen.length < 3 && index < n; index++) {
    if (used.has(index)) continue;
    used.add(index);
    chosen.push(commons[index]);
  }
  return chosen;
}

export function slotCount(pages) {
  const n = Math.floor(Number(pages));
  if (!Number.isFinite(n) || n <= 0) return 0;
  const clamped = Math.min(MAX_PAGES, n);
  return clamped * SLOTS_PER_PAGE;
}

export function firstFreeSlot(occupied, pages) {
  const n = slotCount(pages);
  const has = occupied && typeof occupied.has === 'function' ? (i) => occupied.has(i) : () => false;
  for (let i = 0; i < n; i++) {
    if (!has(i)) return i;
  }
  return -1;
}

/** "1,240 Wolf Bucks"; `{ short: true }` gives "1,240 WB" where the full name does not fit. */
export function formatMoney(n, { short = false } = {}) {
  const value = Number.isFinite(Number(n)) ? Math.trunc(Number(n)) : 0;
  const negative = value < 0;
  const grouped = String(Math.abs(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${negative ? '-' : ''}${grouped} ${short ? MONEY_SHORT : MONEY_NAME}`;
}

/** Kept for existing callers (the amount is still stored in `silver` fields); same output as formatMoney. */
export const formatSilver = formatMoney;

export const REQ_RE = /^[A-Za-z0-9_-]{8,32}$/;

export function validReq(s) {
  return typeof s === 'string' && REQ_RE.test(s);
}
