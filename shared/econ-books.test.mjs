// The shared book rules the server and the client both use: need and pity over read targets, which courses a Skill
// Book can be read for and in which order, and the texts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BOOKS_PER_COURSE, coursesForDepartment, departmentById } from './academics.js';
import { BOOK_LOOP_TEXT, LESSON_BOOKS, bookNeed, bookTargets, defaultBookTarget, noCourseText } from './econ.js';

test('books per course, lesson books and the loop text agree', () => {
  assert.equal(BOOKS_PER_COURSE, 20);
  assert.equal(LESSON_BOOKS, 3);
  assert.match(BOOK_LOOP_TEXT, new RegExp(`${BOOKS_PER_COURSE} books read = course passed \\(\\+3 credits\\)`));
});

test('bookNeed: room is 20 minus the most-read target with room, per department; fresh and nearly finished courses pull hardest; held books reduce it; pity only when no department with room has a book', () => {
  assert.deepEqual(bookNeed({}), { need: {}, pity: null });
  assert.deepEqual(bookNeed({ courses: [{ deptId: 'math', books: 5 }], books: {} }), { need: { math: 15 }, pity: { math: 15 } });
  // Two targets of one department count once, with the smaller room (8: pull max(8, 21 - 8) = 13).
  assert.deepEqual(bookNeed({ courses: [{ deptId: 'math', books: 5 }, { deptId: 'math', books: 12 }], books: {} }).need, { math: 13 });
  // A nearly finished course pulls about as hard as a fresh one: room 3 pulls 18 (17 with a book held), room 20 pulls 20.
  assert.deepEqual(bookNeed({ courses: [{ deptId: 'math', books: 17 }, { deptId: 'cse', books: 0 }], books: {} }),
    { need: { math: 18, cse: 20 }, pity: { math: 18, cse: 20 } });
  assert.deepEqual(bookNeed({ courses: [{ deptId: 'math', books: 17 }], books: { math: 1 } }), { need: { math: 17 }, pity: null });
  // A held book of a department with room stops pity; need floors at 0.
  assert.deepEqual(bookNeed({ courses: [{ deptId: 'math', books: 18 }, { deptId: 'cse', books: 0 }], books: { math: 3 } }),
    { need: { cse: 20 }, pity: null });
  // A full course has no room and no pity.
  assert.deepEqual(bookNeed({ courses: [{ deptId: 'math', books: 20 }], books: {} }), { need: {}, pity: null });
  assert.deepEqual(bookNeed({ courses: [{ deptId: 'math', books: 99 }, null, { books: 1 }, { deptId: '' }], books: { math: -2 } }), { need: {}, pity: null });
});

test('bookTargets: undeclared reads for unlocked unfinished courses; declared only for enrolled ones; order is most books, lower tier, course id; full is marked', () => {
  const list = coursesForDepartment('math', { credits120: false });
  const ids = (t) => t.map((x) => x.courseId);
  assert.deepEqual(ids(bookTargets({ list, declared: false, completed: [], progress: {} })), ['math-1']);
  const after = bookTargets({ list, declared: false, completed: ['math-1'], progress: { 'math-2': 25 } });
  assert.deepEqual(after.map((t) => [t.courseId, t.books, t.full]), [['math-2', BOOKS_PER_COURSE, true]], 'books cap at 20');
  assert.equal(defaultBookTarget(after), null, 'a full target is never the default');
  assert.deepEqual(ids(bookTargets({ list, declared: true, enrolled: [], completed: [] })), [], 'declared with nothing enrolled');
  assert.deepEqual(ids(bookTargets({ list, declared: true, enrolled: ['math-2'], completed: [] })), [], 'an enrolled course still locked');
  assert.deepEqual(ids(bookTargets({ list, declared: true, enrolled: ['math-1'], completed: new Set() })), ['math-1']);
  const wide = coursesForDepartment('math', { credits120: true });
  const t = bookTargets({ list: wide, declared: false, completed: ['math-1'], progress: {} });
  assert.deepEqual(t.map((x) => [x.courseId, x.tier]), [['math-5', 2], ['math-2', 3]]);
  const t2 = bookTargets({ list: wide, declared: false, completed: ['math-1'], progress: { 'math-2': 1 } });
  assert.deepEqual(ids(t2), ['math-2', 'math-5']);
  assert.equal(defaultBookTarget(t2).courseId, 'math-2');
  assert.deepEqual(bookTargets({}), []);
  assert.equal(defaultBookTarget(undefined), null);
});

test('noCourseText names the department, or a neutral word for an unknown one', () => {
  assert.equal(noCourseText('math'), `Enrol in a ${departmentById('math').name} course to read this, or sell it at the bookstore counter in the Joe.`);
  assert.equal(noCourseText('nope'), 'Enrol in a matching course to read this, or sell it at the bookstore counter in the Joe.');
});

// ---- course Skill Books ----

test('course books: one per course of the widest catalogue, named by course code, tradeable, stack 50, the book band; the base catalogue is a subset', async () => {
  const { BASE_COURSES, EXPANDED_COURSES, courseById } = await import('./academics.js');
  const { COURSE_BOOK_COUNT, COURSE_BOOK_ITEMS, ITEMS, bandFor, courseBookId, courseOfBook, isCourseBook, isDeptBook, itemById, bookIdFor, stackSize, isTradeable } = await import('./econ.js');
  assert.equal(COURSE_BOOK_COUNT, 56);
  assert.equal(EXPANDED_COURSES.length, 56);
  assert.deepEqual(COURSE_BOOK_ITEMS.map((i) => i.courseId), EXPANDED_COURSES.map((c) => c.id));
  for (const c of BASE_COURSES) assert.ok(courseBookId(c.id), `base course ${c.id} has a book`);
  const book = itemById('book.math-5');
  assert.deepEqual({ ...book, band: { ...book.band } }, {
    id: 'book.math-5', name: 'MATH 181 Skill Book', category: 'book', stack: 50, tradeable: true, courseId: 'math-5', deptId: 'math', band: { min: 10, max: 400 },
  });
  for (const c of EXPANDED_COURSES) {
    const id = courseBookId(c.id);
    assert.equal(id, `book.${c.id}`);
    assert.equal(itemById(id).name, `${courseById(c.id, { credits120: true }).code} Skill Book`);
    assert.equal(itemById(id).deptId, c.deptId);
    assert.equal(stackSize(id), 50);
    assert.equal(isTradeable(id), true);
    assert.deepEqual(bandFor(id), { min: 10, max: 400 });
    assert.equal(isCourseBook(id), true);
    assert.equal(isDeptBook(id), false);
    assert.equal(courseOfBook(id), c.id);
    assert.equal(bookIdFor(c.id), null, 'a course id is never a department book');
  }
  assert.equal(new Set(ITEMS.map((i) => i.id)).size, ITEMS.length, 'ids unique');
  for (const id of ['book.math', 'chest.book', 'wear.top.sierra-dusk', 'book.nope', null, 7]) {
    assert.equal(isCourseBook(id), false, String(id));
    assert.equal(courseOfBook(id), null, String(id));
  }
  assert.equal(isDeptBook('book.math'), true);
  assert.equal(courseBookId('math'), null);
  assert.equal(courseBookId('nope-1'), null);
  assert.equal(courseBookId(5), null);
});

test('courseBookRefusal: not offered, passed, prerequisite, not on the plan, plan full; undeclared reads any unlocked unfinished course; a read never needs enrolment for undeclared', async () => {
  const { courseById } = await import('./academics.js');
  const { courseBookRefusal, courseBookRefusalText, COURSE_BOOK_REASONS, BOOK_SELL_HINT } = await import('./econ.js');
  const m5 = courseById('math-5', { credits120: true });
  assert.equal(courseBookRefusal({ course: null }), 'not_offered');
  assert.equal(courseBookRefusal({ course: m5, completed: ['math-1', 'math-5'] }), 'passed');
  assert.equal(courseBookRefusal({ course: m5, completed: [] }), 'prereq');
  assert.equal(courseBookRefusal({ course: m5, completed: new Set(['math-1']) }), null, 'undeclared: unlocked, unfinished');
  assert.equal(courseBookRefusal({ course: m5, completed: ['math-1'], declared: true, enrolled: [] }), 'not_on_plan');
  assert.equal(courseBookRefusal({ course: m5, completed: ['math-1'], declared: true, enrolled: ['cse-1', 'econ-1', 'nres-1', 'english-1'] }), 'plan_full');
  assert.equal(courseBookRefusal({ course: m5, completed: ['math-1'], declared: true, enrolled: ['cse-1', 'econ-1', 'nres-1', 'english-1'], load: 3 }), 'not_on_plan', 'load counts toward the plan');
  assert.equal(courseBookRefusal({ course: m5, completed: ['math-1'], declared: true, enrolled: ['math-5'] }), null);
  assert.deepEqual([...COURSE_BOOK_REASONS], ['passed', 'prereq', 'not_on_plan', 'plan_full', 'not_offered']);
  assert.equal(BOOK_SELL_HINT, 'Sell it at the counter or trade it in the Market.');
  for (const reason of [...COURSE_BOOK_REASONS, 'other']) {
    const text = courseBookRefusalText(reason, 'math-5');
    assert.ok(text.endsWith(BOOK_SELL_HINT), text);
  }
  assert.equal(courseBookRefusalText('prereq', 'math-5'), `Pass MATH 126 first to read this. ${BOOK_SELL_HINT}`);
  assert.equal(courseBookRefusalText('passed', 'math-5'), `You have passed MATH 181 already. ${BOOK_SELL_HINT}`);
  assert.equal(courseBookRefusalText('not_on_plan', 'math-5'), `MATH 181 is not on your degree plan. ${BOOK_SELL_HINT}`);
  assert.match(courseBookRefusalText('plan_full', 'math-5'), /plan is full \(4 courses\)/);
});

test('the loop text says the rule with the constants (20 books, +3 credits) and where unusable books go', async () => {
  const { COURSE_CREDITS } = await import('./academics.js');
  assert.equal(BOOK_LOOP_TEXT, `Get Skill Books for your courses from lessons, study tasks and Book Chests. Each book counts for its own course: ${BOOKS_PER_COURSE} books read = course passed (+${COURSE_CREDITS} credits). Sell the books you cannot use at the counter or trade them in the Market.`);
});

test('the market place: one entry at the Quad snowman area that covers the three snowmen and both forts; atMarketPlace is a plain distance test', async () => {
  const { MARKET_PLACE, atMarketPlace, OWNER_ANSWERS } = await import('./econ.js');
  assert.deepEqual({ ...MARKET_PLACE }, { id: 'quad-market', name: 'Market board', x: 140, z: 524, r: 14 });
  assert.ok(Object.isFrozen(MARKET_PLACE));
  // The snowmen and forts of src/snow/quad.js.
  for (const [x, z] of [[137.2, 517.8], [145.6, 523.4], [142.8, 529.8], [145.0, 521.5], [134.5, 518.5]]) assert.ok(atMarketPlace(x, z), `${x},${z}`);
  assert.equal(atMarketPlace(140 + 14, 524), true, 'the edge counts');
  assert.equal(atMarketPlace(140 + 14.01, 524), false);
  assert.equal(atMarketPlace(NaN, 524), false);
  assert.equal(atMarketPlace(140, 524, null), false);
  assert.equal(OWNER_ANSWERS.marketPlace, 'Joe Crowley Student Union', 'the counter and the clothing store stay at the Joe');
});

test('validMarketKinds: absent or null is no filter; 1..60 distinct ids of tradeable items; anything else is refused', async () => {
  const { validMarketKinds, MARKET, ITEMS } = await import('./econ.js');
  assert.equal(MARKET.maxKinds, 60);
  assert.equal(validMarketKinds(undefined), true);
  assert.equal(validMarketKinds(null), true);
  assert.equal(validMarketKinds(['book.math-5']), true);
  assert.equal(validMarketKinds(['book.math', 'book.math-5', 'wear.top.tahoe-ember']), true);
  const tradeable = ITEMS.filter((i) => i.tradeable).map((i) => i.id);
  assert.equal(validMarketKinds(tradeable.slice(0, 60)), true);
  assert.equal(validMarketKinds(tradeable.slice(0, 61)), false);
  for (const bad of [[], ['book.math', 'book.math'], ['chest.book'], ['box.wear'], ['book.nope'], 'book.math', [1], [null], {}, 3]) {
    assert.equal(validMarketKinds(bad), false, JSON.stringify(bad));
  }
});

test('courseChestPlan: declared on-course set is the enrolled readable courses with room; weight max(room, 21 - room) minus held course books; major = the major department\'s other courses; pity only when nothing usable is held', async () => {
  const { coursesForCatalog } = await import('./academics.js');
  const { courseChestPlan } = await import('./econ.js');
  const catalogue = coursesForCatalog({ credits120: true });
  const base = { catalogue, declared: true, majorDeptId: 'math', completed: ['math-1'], progress: {}, held: {} };
  // math-6 is enrolled but locked (needs math-2): out of the set; cse-1 fresh: 20; math-5 at 17 read: room 3, pull 18.
  const p = courseChestPlan({ ...base, enrolled: ['cse-1', 'math-5', 'math-6'], progress: { 'math-5': 17 } });
  assert.deepEqual(p.onCourse, [['cse-1', 20], ['math-5', 18]]);
  assert.deepEqual(p.major, catalogue.filter((c) => c.deptId === 'math' && !['cse-1', 'math-5'].includes(c.id)).map((c) => c.id));
  assert.equal(p.any.length, 56);
  assert.equal(p.pity, true);
  // A held math-5 book lowers its weight and stops pity; held books covering the room drop the course out.
  const q = courseChestPlan({ ...base, enrolled: ['cse-1', 'math-5'], progress: { 'math-5': 17 }, held: { 'book.math-5': 1 } });
  assert.deepEqual([q.onCourse, q.pity], [[['cse-1', 20], ['math-5', 17]], false]);
  const r = courseChestPlan({ ...base, enrolled: ['cse-1', 'math-5'], progress: { 'math-5': 17 }, held: { 'book.math-5': 3 } });
  assert.deepEqual(r.onCourse, [['cse-1', 20]]);
  // A department book of an on-course course is usable (the wildcard): no pity.
  const w = courseChestPlan({ ...base, enrolled: ['cse-1'], held: { 'book.cse': 1 } });
  assert.deepEqual([w.onCourse, w.pity], [[['cse-1', 20]], false]);
  // A book of another course does not count as usable.
  const o = courseChestPlan({ ...base, enrolled: ['cse-1'], held: { 'book.cse-5': 4, 'book.math': 2 } });
  assert.equal(o.pity, true);
  // Passed and full courses are out; an empty set means no pity.
  const e = courseChestPlan({ ...base, enrolled: ['math-1'] });
  assert.deepEqual([e.onCourse, e.pity], [[], false]);
});

test('courseChestPlan: undeclared on-course set is the unlocked unfinished courses with books read, else every unlocked unfinished course; no major bucket', async () => {
  const { coursesForCatalog } = await import('./academics.js');
  const { courseChestPlan } = await import('./econ.js');
  const catalogue = coursesForCatalog({ credits120: false });
  const fresh = courseChestPlan({ catalogue, declared: false, completed: [], progress: {}, held: {} });
  assert.deepEqual(fresh.onCourse.map((x) => x[0]).sort(), catalogue.filter((c) => !c.prereq).map((c) => c.id).sort());
  assert.ok(fresh.onCourse.every((x) => x[1] === 20));
  assert.deepEqual(fresh.major, []);
  assert.equal(fresh.any.length, 36);
  const started = courseChestPlan({ catalogue, declared: false, majorDeptId: 'math', completed: ['math-1'], progress: { 'math-2': 4, 'cse-2': 3 }, held: {} });
  assert.deepEqual(started.onCourse, [['math-2', 16]], 'cse-2 is locked (cse-1 not passed)');
});

test('rollCourseChest: only course books; 80/13/7 buckets with fall-through; pity makes the first pick on-course; the clothing bonus as before', async () => {
  const { rollCourseChest, rollBookChest, CHEST_BUCKETS, courseOfBook, CLOTHING_BONUS } = await import('./econ.js');
  assert.deepEqual({ ...CHEST_BUCKETS }, { onCourse: 800, major: 130, any: 70 });
  let seed = 12345;
  const rng = (n) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor((seed / 2 ** 32) * n); };
  const any = ['cse-1', 'math-1', 'math-2', 'nres-1', 'econ-1'];
  const plan = { onCourse: [['cse-1', 10]], major: ['math-1', 'math-2'], any, pity: false };
  const tally = { on: 0, major: 0, other: 0, wear: 0, chests: 0 };
  const N = 40000;
  for (let i = 0; i < N; i++) {
    const drop = rollCourseChest({ rng, plan });
    tally.chests++;
    for (const d of drop) {
      const c = courseOfBook(d.id);
      if (!c) { assert.match(d.id, /^wear\./); tally.wear += d.qty; continue; }
      // On-course picks are cse-1; any-bucket picks spread over `any` (cse-1 and math-1/2 included).
      if (c === 'cse-1') tally.on += d.qty; else if (c === 'math-1' || c === 'math-2') tally.major += d.qty; else tally.other += d.qty;
    }
  }
  const picks = tally.on + tally.major + tally.other;
  assert.ok(Math.abs(picks / N - 3) < 0.03, `mean 3 books a chest: ${picks / N}`);
  // Expected shares: cse-1 = 0.80 + 0.07/5; math-1/2 = 0.13 + 0.07*2/5; the other two = 0.07*2/5.
  assert.ok(Math.abs(tally.on / picks - 0.814) < 0.01, `on ${tally.on / picks}`);
  assert.ok(Math.abs(tally.major / picks - 0.158) < 0.01, `major ${tally.major / picks}`);
  assert.ok(Math.abs(tally.other / picks - 0.028) < 0.005, `other ${tally.other / picks}`);
  const wearRate = tally.wear / N;
  assert.ok(Math.abs(wearRate - (CLOTHING_BONUS.rarePer10000 + CLOTHING_BONUS.uncommonPer10000) / 10000) < 0.006, `wear ${wearRate}`);
  // Fall-through: no on-course set goes to major; no major goes to any.
  for (let i = 0; i < 500; i++) {
    for (const d of rollCourseChest({ rng, plan: { onCourse: [], major: ['math-2'], any: ['nres-1'], pity: true } })) {
      if (courseOfBook(d.id)) assert.ok(['book.math-2', 'book.nres-1'].includes(d.id));
    }
    for (const d of rollCourseChest({ rng, plan: { onCourse: [], major: [], any: ['nres-1'] } })) {
      if (courseOfBook(d.id)) assert.equal(d.id, 'book.nres-1');
    }
  }
  // Pity: the first pick is on-course with no bucket draw. A scripted rng: count 2 (draw 0), pity pick (weighted, 0),
  // second pick: bucket 999 (any), index 0; clothing 9999 (none).
  const script = [0, 0, 999, 0, 9999];
  const scripted = (n) => { const v = script.shift(); assert.ok(v !== undefined && v < n, `draw ${v} < ${n}`); return v; };
  assert.deepEqual(rollCourseChest({ rng: scripted, plan: { onCourse: [['geology-1', 20]], major: ['math-1'], any: ['nres-1'], pity: true } }),
    [{ id: 'book.geology-1', qty: 1 }, { id: 'book.nres-1', qty: 1 }]);
  assert.equal(script.length, 0);
  // Without pity, the same first draw goes through the bucket roll.
  const script2 = [0, 900, 0, 999, 0, 9999];
  const scripted2 = (n) => { const v = script2.shift(); assert.ok(v !== undefined && v < n, `draw ${v} < ${n}`); return v; };
  assert.deepEqual(rollCourseChest({ rng: scripted2, plan: { onCourse: [['geology-1', 20]], major: ['math-1'], any: ['nres-1'], pity: false } }),
    [{ id: 'book.math-1', qty: 1 }, { id: 'book.nres-1', qty: 1 }]);
  // Bad plan entries are ignored, never dropped.
  for (let i = 0; i < 200; i++) {
    for (const d of rollCourseChest({ rng, plan: { onCourse: [['nope', 5], ['math-1', -1], 'x'], major: ['math'], any: ['cse-1'] } })) {
      if (courseOfBook(d.id) || d.id.startsWith('book.')) assert.equal(d.id, 'book.cse-1');
    }
  }
  void rollBookChest;
});
