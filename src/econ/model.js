// Pure models for the ECON windows: what an item is and does, the grid of one page, the degree plan view, whether
// the player stands at a study task place, and what a drop means. No DOM.
import { DEFAULT_CREDITS_120, courseById, departmentById, hexColor } from '../../shared/academics.js';
import { itemById, BAG_COLS, SLOTS_PER_PAGE, MAX_ENROLLED, MAX_PAGES, PAGE_PRICES, COUNTER, TASK_POOLS, BOOK_COUNT_WEIGHTS, BOOKS_PER_COURSE, BOOK_LOOP_TEXT } from '../../shared/econ.js';
import { planFor, planProgress, BASE_PLAN_COURSE_COUNT, GRADUATION_CREDITS_TARGET } from '../../shared/degree-plans.js';
import { WEAR_SLOT_LABEL } from '../../shared/econ-season.js';
import { UNR_CHEST_ID, UNR_CHEST_TOOLTIP } from '../../shared/econ-unr.js';
import { booksNeed } from '../firstclass/screens.js';

export const WEAR_SLOTS = Object.freeze([
  Object.freeze({ id: 'hat', label: 'Hat', later: true }),
  Object.freeze({ id: 'top', label: 'Top' }),
  Object.freeze({ id: 'bottom', label: 'Bottom' }),
  Object.freeze({ id: 'shoes', label: 'Shoes' }),
]);
const WEAR_LABEL = { ...Object.fromEntries(WEAR_SLOTS.map((w) => [w.id, w.label])), ...WEAR_SLOT_LABEL }; // WARDROBE: 'hands'
const CHEST_COLOR = '#d9a441';
const UNR_CHEST_COLOR = '#2864a8';
// how many Skill Books a Book Chest holds (shared/econ.js BOOK_COUNT_WEIGHTS: 2, 3 or 4)
const CHEST_BOOKS = (() => {
  const ns = (Array.isArray(BOOK_COUNT_WEIGHTS) ? BOOK_COUNT_WEIGHTS : []).map((w) => Number(w?.[0])).filter((n) => Number.isInteger(n) && n > 0);
  if (!ns.length) return 'Skill Books';
  const lo = Math.min(...ns), hi = Math.max(...ns);
  return `${lo === hi ? lo : lo + '-' + hi} Skill Books`;
})();
const BOX_COLOR = '#5fb3a9';

/** Short course code as players read it: "CSE 2" (legacy) or "CS 202" (CREDITS_120=1). */
export function courseCode(id, opts) {
  const credits120 = opts && typeof opts === 'object' && 'credits120' in opts
    ? opts.credits120 === true
    : DEFAULT_CREDITS_120;
  const c = courseById(id, { credits120 });
  if (!c) return String(id || '');
  if (credits120 && c.code) return c.code;
  return `${departmentById(c.deptId)?.short || c.deptId} ${c.tier}`;
}

/** A course book's course code as its item name gives it ("MATH 181" of "MATH 181 Skill Book"). */
export function courseBookCode(it) {
  const name = typeof it?.name === 'string' ? it.name : '';
  return name.endsWith(' Skill Book') ? name.slice(0, -' Skill Book'.length) : String(it?.courseId || '');
}

/** What a kind is, as the tooltip and the action row show it. */
export function itemInfo(kind, { bound = false } = {}) {
  const it = itemById(kind);
  if (!it) return { kind, name: 'Unknown item', category: 'unknown', color: '#8a94a3', does: '', tradeable: false, bound, usable: false };
  const base = { kind, name: it.name, category: it.category, tradeable: it.tradeable === true && !bound, bound: bound || it.tradeable !== true, usable: true };
  switch (it.category) {
    case 'chest':
      if (it.id === UNR_CHEST_ID) {
        return { ...base, color: UNR_CHEST_COLOR, does: UNR_CHEST_TOOLTIP, verb: 'Open' };
      }
      return { ...base, color: CHEST_COLOR, does: `Open: ${CHEST_BOOKS}, sometimes a clothing piece`, verb: 'Open', loop: BOOK_LOOP_TEXT };
    case 'box':
      return { ...base, color: BOX_COLOR, does: 'Open: 1 clothing piece', verb: 'Open' };
    case 'book': {
      const d = departmentById(it.deptId);
      const color = d ? hexColor(d.color) : '#8fb8ee';
      if (typeof it.courseId === 'string') {
        // a course book counts for its own course only (named by the item: "MATH 181 Skill Book")
        const code = courseBookCode(it);
        return { ...base, color, deptId: it.deptId, courseId: it.courseId, code, wild: false, does: `Read: +1 book read for ${code}`, verb: 'Read', loop: BOOK_LOOP_TEXT };
      }
      // a department book: a wildcard for any course of its department the holder can read now
      return { ...base, color, deptId: it.deptId, courseId: null, code: null, wild: true, does: `Wildcard: +1 book read for any ${d ? d.name + ' ' : ''}course`, verb: 'Read', loop: BOOK_LOOP_TEXT };
    }
    case 'wear':
      return { ...base, color: hexColor(it.color), wearSlot: it.wearSlot, rarity: it.rarity, does: `Wear: ${WEAR_LABEL[it.wearSlot] || it.wearSlot}${it.rarity ? ' · ' + it.rarity : ''}`, verb: 'Wear' };
    case 'pet':
      return {
        ...base,
        color: hexColor(it.color),
        species: it.species,
        rarity: it.rarity,
        does: base.bound ? 'Summon or dismiss companion pet' : 'Unseal & bond companion pet',
        verb: base.bound ? 'Summon' : 'Unseal',
      };
    case 'quest':
      // PROF_ERRANDS: a bound quest parcel (shared/econ-errands.js). Unconditional — a rolled-back client still renders
      // and cleans up any leftover quest item. Never usable or consumable; the desc names its recipient/destination.
      return {
        ...base,
        color: hexColor(it.color, '#e6a832'),
        does: it.desc || 'Bound quest parcel — deliver it to finish the errand.',
        usable: false,
        quest: true,
      };
    case 'keepsake':
      // QUAD_FUN: bound cosmetic plushie or keychain from the Wolf Pack Claw (shared/quadfun.js).
      return {
        ...base,
        color: hexColor(it.color, '#f2cf88'),
        subkind: it.subkind || 'keepsake',
        rarity: it.rarity || 'keepsake',
        does: it.blurb || 'Bound campus keepsake from the Quad Claw Machine.',
        usable: false,
      };
    default:
      return { ...base, color: '#8a94a3', does: '', usable: false };
  }
}

/** Items the inventory may show. A visitor (student:false) sees clothes and keepsakes only: no chests, boxes or books. */
export function visibleItems(state) {
  const items = Array.isArray(state?.items) ? state.items : [];
  if (state && state.student === false) {
    return items.filter((it) => {
      const cat = itemById(it.kind)?.category;
      return cat === 'wear' || cat === 'keepsake';
    });
  }
  return items;
}

/** The 45 cells of page `page` (0-based): each the bag item in that slot, or null. */
export function gridCells(state, page = 0) {
  const cells = new Array(SLOTS_PER_PAGE).fill(null);
  const start = page * SLOTS_PER_PAGE;
  for (const it of visibleItems(state)) {
    if (it.place !== 'bag' || !Number.isInteger(it.slot)) continue;
    const i = it.slot - start;
    if (i >= 0 && i < SLOTS_PER_PAGE && !cells[i]) cells[i] = it;
  }
  return cells;
}

export const pendingItems = (state) => visibleItems(state).filter((it) => it.place === 'pending');

export function wornBySlot(state) {
  const out = {};
  for (const it of Array.isArray(state?.items) ? state.items : []) {
    if (it.place !== 'worn') continue;
    const slot = it.wearSlot || itemById(it.kind)?.wearSlot;
    if (slot && !out[slot]) out[slot] = it;
  }
  return out;
}

/** Page tab model: page 2 is locked with its price until bought. */
const ROMAN = ['I', 'II', 'III', 'IV', 'V'];
export const pageLabel = (i) => ROMAN[i] || String(i + 1);

/**
 * Labels for the server's ledger kinds (server/econ/store.js LEDGER_KINDS), for a ledger line on screen. v1 shows no
 * ledger (no frame carries its rows), so only the one kind with player-facing text in v1 is here: the UNR welcome grant
 * (+100 Wolf Bucks once, `unr_welcome`), whose client text is at most this label. null: no label.
 */
export const LEDGER_LABEL = Object.freeze({ unr_welcome: 'UNR welcome' });
export const ledgerLabel = (kind) => (Object.hasOwn(LEDGER_LABEL, kind) ? LEDGER_LABEL[kind] : null);
const ownedPages = (state) => Math.max(1, Math.min(MAX_PAGES, Math.floor(Number(state?.pages)) || 1));

// Pages a player can buy now. Spec section 5.5: the third page (6,000) is "cut two", a later phase, and the
// the ECON server refuses it (page_max). Turning page III on later is this one line (up to MAX_PAGES).
export const BUYABLE_PAGES = 2;

/**
 * Tabs: every page up to BUYABLE_PAGES (a page not owned yet is locked at its price), plus any further page the
 * server says the player owns (so items in slots 90+ show if a later server grants page III).
 */
export function pageTabs(state) {
  const owned = ownedPages(state);
  const n = Math.min(MAX_PAGES, Math.max(BUYABLE_PAGES, owned));
  return Array.from({ length: n }, (_, i) => (i === 0
    ? { page: 0, label: pageLabel(0), locked: false }
    : { page: i, label: pageLabel(i), locked: owned < i + 1, price: PAGE_PRICES[i] }));
}

/**
 * Joe's (the bookstore by the Joe, spec 5): what the counter buys (unbound Skill Books in the bag, COUNTER.bookPrice
 * each, caps.counterLeft more today) and this week's campus-store rack (econ_state.rack, prices from shared/econ.js).
 * null when the player is not at Joe's. A visitor has no books, so no counter, but may buy clothes.
 */
export function joeModel(state) {
  if (!state?.atJoe) return null;
  const left = Math.max(0, Number(state.caps?.counterLeft) || 0);
  let counter = null;
  if (state.student !== false) {
    const held = new Map();
    for (const it of state.items || []) {
      if (it.place !== 'bag' || it.bound || itemById(it.kind)?.category !== 'book') continue;
      held.set(it.kind, (held.get(it.kind) || 0) + it.qty);
    }
    const rows = [...held].map(([kind, qty]) => ({ kind, name: itemInfo(kind).name, color: itemInfo(kind).color, qty, sellAll: Math.min(qty, left) }))
      .sort((a, b) => a.name.localeCompare(b.name));
    counter = { price: COUNTER.bookPrice, left, rows };
  }
  const silver = Number(state.silver) || 0;
  const rack = (state.rack || []).map((kind) => {
    const it = itemById(kind);
    if (!it || !Number.isInteger(it.storePrice)) return null;
    const info = itemInfo(kind);
    return { kind, name: info.name, color: info.color, slot: info.wearSlot, price: it.storePrice, afford: silver >= it.storePrice };
  }).filter(Boolean);
  return { counter, rack };
}

/** The page econ_page_buy would unlock next (pages are bought in order), or null when no page is on offer. */
export function nextPage(state) {
  const owned = ownedPages(state);
  return owned >= Math.min(BUYABLE_PAGES, MAX_PAGES) ? null : { page: owned, label: pageLabel(owned), price: PAGE_PRICES[owned] };
}

/** Next focus index for an arrow key inside one page grid. */
export function moveFocus(index, key, cols = BAG_COLS, count = SLOTS_PER_PAGE) {
  let i = index;
  if (key === 'ArrowLeft') i = index % cols === 0 ? index : index - 1;
  else if (key === 'ArrowRight') i = index % cols === cols - 1 ? index : index + 1;
  else if (key === 'ArrowUp') i = index - cols;
  else if (key === 'ArrowDown') i = index + cols;
  return Math.max(0, Math.min(count - 1, i));
}

/**
 * What dropping `item` on `target` sends, or null for nothing.
 * target: { type: 'slot', slot } (a global bag slot) | { type: 'wear', wearSlot }.
 * Dropping on a stack of the same kind merges (the server does it); Shift splits half of the stack off.
 */
export function dropAction(item, target, { shift = false, occupant = null } = {}) {
  if (!item || !target) return null;
  if (target.type === 'wear') {
    const info = itemInfo(item.kind);
    if (info.category !== 'wear' || info.wearSlot !== target.wearSlot) return null;
    return { t: 'use', itemId: item.id };
  }
  if (target.type !== 'slot' || !Number.isInteger(target.slot)) return null;
  if (item.place === 'bag' && item.slot === target.slot) return null;
  if (shift && item.qty > 1) {
    if (occupant && (occupant.kind !== item.kind || occupant.bound !== item.bound)) return null; // a split needs room
    return { t: 'move', itemId: item.id, slot: target.slot, qty: Math.floor(item.qty / 2) };
  }
  const merge = !!occupant && occupant.kind === item.kind && occupant.bound === item.bound;
  return { t: 'move', itemId: item.id, slot: target.slot, merge };
}

/** Why a course with books read cannot take a book now: its prerequisite, or it is not on the plan. */
export function notTargetReason(courseId, done, catalogOpts) {
  const c = courseById(courseId, catalogOpts);
  if (c?.prereq && !done.has(c.prereq)) return `Needs ${courseCode(c.prereq, catalogOpts)} first`;
  return 'Not on your plan';
}

/**
 * The bars of a player with no major (no plan): one per course the server lists (every unlocked course, and any
 * course with books read), then the courses passed. null before the bar list has come (fail closed).
 */
export function coursesModel(year, econ) {
  if (!econ || econ.books !== true) return null;
  const credits120 = year && typeof year === 'object' && 'credits120' in year ? year.credits120 === true : DEFAULT_CREDITS_120;
  const catalogOpts = { credits120 };
  const done = new Set(Array.isArray(year?.coursesCompleted) ? year.coursesCompleted : []);
  const per = econ.booksPerCourse || BOOKS_PER_COURSE;
  const name = (id) => ({ courseId: id, code: courseCode(id, catalogOpts), title: courseById(id, catalogOpts)?.title || id });
  // FIRST_CLASS: YEAR's state carries firstClass while the switch is on; its course's bar is out of its own number
  const perOf = (id) => booksNeed(id, year?.firstClass || null, per);
  const rows = (econ.courses || []).filter((c) => !done.has(c.courseId)).map((c) => ({
    ...name(c.courseId), books: Math.min(perOf(c.courseId), c.books), per: perOf(c.courseId), target: c.target,
    reason: c.target ? null : notTargetReason(c.courseId, done, catalogOpts),
  }));
  // the started ones first (most books read), then the catalogue order the server sent
  const order = new Map(rows.map((r, i) => [r.courseId, i]));
  rows.sort((a, b) => b.books - a.books || order.get(a.courseId) - order.get(b.courseId));
  const passed = [...done].filter((id) => courseById(id, catalogOpts)).map((id) => ({ ...name(id), passed: true }));
  return { rows, passed, per, header: 'Your courses' };
}

/**
 * Degree plan view. year: YEAR client state (department, coursesCompleted in order, courseSessions, credits);
 * econ: econ state (enrol, progress, courses). Returns null without a department.
 */
export function planModel(year, econ) {
  const deptId = year?.department;
  const credits120 = year && typeof year === 'object' && 'credits120' in year
    ? year.credits120 === true
    : DEFAULT_CREDITS_120;
  const catalogOpts = { credits120 };
  const plan = planFor(deptId, catalogOpts);
  if (!plan) return null;
  const completed = Array.isArray(year?.coursesCompleted) ? year.coursesCompleted : [];
  const done = new Set(completed);
  const prog = planProgress(plan, completed);
  const enrolled = new Map((econ?.enrol || []).map((e) => [e.courseId, e]));
  const load = enrolled.size;
  // books read per course (econ_state.progress), shown only once the server has sent the bar list (fail closed)
  const hasBooks = econ?.books === true;
  const per = econ?.booksPerCourse || BOOKS_PER_COURSE;
  const perOf = (id) => booksNeed(id, year?.firstClass || null, per); // FIRST_CLASS: see coursesModel
  const booksOf = (id) => (hasBooks ? Math.min(perOf(id), Math.max(0, Number(econ.progress?.[id]) || 0)) : null);
  const row = (courseId, blockFilledBy) => {
    const c = courseById(courseId, catalogOpts);
    const per = perOf(courseId);
    const base = { courseId, code: courseCode(courseId, catalogOpts), title: c?.title || courseId, deptId: c?.deptId || null };
    if (done.has(courseId)) return { ...base, status: blockFilledBy.includes(courseId) ? 'done' : 'elective' };
    const e = enrolled.get(courseId);
    const books = booksOf(courseId);
    if (e) return { ...base, status: 'enrolled', books, per };
    // a course off the plan with books read: its bar shows dimmed, with why it takes no book now
    const off = books ? { books, per, dim: notTargetReason(courseId, done, catalogOpts) } : {};
    if (c?.prereq && !done.has(c.prereq)) return { ...base, ...off, status: 'locked', reason: `Needs ${courseCode(c.prereq, catalogOpts)}` };
    if (load >= MAX_ENROLLED) return { ...base, ...off, status: 'full', reason: `Load full (${MAX_ENROLLED} of ${MAX_ENROLLED})` };
    return { ...base, ...off, status: 'open' };
  };
  const blocks = plan.blocks.map((b, i) => {
    const p = prog.blocks[i];
    const ids = b.kind === 'all' ? b.courses : b.options;
    const rows = ids.map((id) => {
      const r = row(id, p.filledBy);
      // the other side of a filled choice: it can still be taken, and then counts as an elective
      if (b.kind === 'one' && p.done && !p.filledBy.includes(id) && r.status !== 'elective') r.note = 'Counts as an elective';
      return r;
    });
    return { id: b.id, label: b.label, kind: b.kind, done: p.done, filled: p.filledBy.length, need: p.need, rows };
  });
  const inPlan = new Set(blocks.flatMap((b) => b.rows.map((r) => r.courseId)));
  const electivesEnrolled = [...enrolled.values()].filter((e) => !inPlan.has(e.courseId)).map((e) => row(e.courseId, []));
  // courses outside the plan blocks and not enrolled that have books read (the server's bar list): shown dimmed
  const shown = new Set([...inPlan, ...enrolled.keys()]);
  const otherBooks = hasBooks ? (econ.courses || []).filter((c) => !shown.has(c.courseId) && !done.has(c.courseId) && c.books > 0)
    .map((c) => row(c.courseId, [])) : [];
  const credits = Math.max(0, Math.floor(Number(year?.credits) || 0));
  const planTotal = plan.planCourseCount || BASE_PLAN_COURSE_COUNT;
  const electiveNeed = plan.electiveNeed || 0;
  return {
    deptId,
    credits120: !!plan.credits120,
    blocks,
    planCompleted: prog.planCompleted,
    planTotal,
    credits,
    creditsTarget: GRADUATION_CREDITS_TARGET,
    electives: prog.electives,
    electiveNeed,
    electivesEnrolled,
    otherBooks,
    hasBooks,
    load,
    header: `Degree plan: ${prog.planCompleted} of ${planTotal} plan courses · ${credits} / ${GRADUATION_CREDITS_TARGET} credits`,
  };
}

// ---- places ----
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
  const t = len2 <= 1e-9 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}
export function distToFootprint(fp, x, z) {
  if (!Array.isArray(fp) || fp.length < 3) return Infinity;
  if (pointInPoly(fp, x, z)) return 0;
  let best = Infinity;
  for (let i = 0, j = fp.length - 1; i < fp.length; j = i++) best = Math.min(best, segDist(x, z, fp[j][0], fp[j][1], fp[i][0], fp[i][1]));
  return best;
}

/** name (lower case) → { name, x, z, ref, fp } from world.places, api.places and building footprints. */
export function placeIndex(world, places = []) {
  const byId = new Map((world?.buildings || []).map((b) => [b.id, b]));
  const out = new Map();
  for (const p of [...(world?.places || []), ...(places || [])]) {
    if (!p || typeof p.name !== 'string' || !Number.isFinite(p.x) || !Number.isFinite(p.z)) continue;
    const key = p.name.toLowerCase();
    if (out.has(key)) continue;
    const b = p.ref ? byId.get(p.ref) : null;
    out.set(key, { name: p.name, x: p.x, z: p.z, ref: p.ref || null, fp: b?.fp || p.fp || null });
  }
  return out;
}

/** The same test as the server's campus.isAtPlace (radius from the place, or 14 m from its building). Display only. */
export function atPlace(place, r, x, z, pad = 14) {
  if (!place || !Number.isFinite(x) || !Number.isFinite(z)) return false;
  if (Math.hypot(x - place.x, z - place.z) <= (r || 28)) return true;
  return place.fp ? distToFootprint(place.fp, x, z) <= pad : false;
}

/** The open study task whose place the player stands at, or null. */
/** A task's radius: its pool entry's (shared/econ.js TASK_POOLS, by department and place), else 30 m. */
export function taskRadius(t) {
  const pool = TASK_POOLS[t?.deptId] || [];
  return pool.find((e) => e.place === t?.place)?.r || 30;
}

/** The open study task whose place the player stands at, or null (econ_state.tasks: every listed task is open). */
export function taskAtPlayer(tasks, index, player) {
  if (!player) return null;
  for (const t of tasks || []) {
    if (!t.place) continue;
    const p = index.get(t.place.toLowerCase());
    if (p && atPlace(p, taskRadius(t), player.x, player.z)) return t;
  }
  return null;
}
