// FIRST_CLASS pure rules (shared/first-class.js): the pass number, the cfg contract, the player's step, "Next +3 cr".
import test from 'node:test';
import assert from 'node:assert/strict';
import { BOOKS_PER_COURSE, EXPANDED_COURSES, courseById } from './academics.js';
import { LESSON_BOOKS, courseBookId } from './econ.js';
import {
  FIRST_CLASS_BOOKS, FIRST_CLASS_COURSE_ID, FIRST_CLASS_DEPT_ID, FIRST_CLASS_QUEST_ID, booksToPass, booksToPassFor,
  firstClassCfg, firstClassCourse, firstClassStep, nextCredits, nextCreditsText, parseFirstClassCfg,
} from './first-class.js';

const CFG = firstClassCfg(true);

test('the first-class course is GEOL 101, one lesson hands exactly its books, and it has its own Skill Book', () => {
  const c = courseById(FIRST_CLASS_COURSE_ID, { credits120: true });
  assert.equal(c.code, 'GEOL 101');
  assert.equal(c.deptId, FIRST_CLASS_DEPT_ID);
  assert.equal(c.prereq, null, 'open to a new player');
  assert.equal(FIRST_CLASS_BOOKS, LESSON_BOOKS);
  assert.ok(FIRST_CLASS_BOOKS < BOOKS_PER_COURSE);
  assert.equal(courseBookId(FIRST_CLASS_COURSE_ID), 'book.geology-1');
  assert.equal(firstClassCourse().id, FIRST_CLASS_COURSE_ID);
  assert.equal(FIRST_CLASS_QUEST_ID, 'first-class');
});

test('booksToPass: only the first-class course, only while the switch is on', () => {
  for (const c of EXPANDED_COURSES) {
    assert.equal(booksToPass(c.id, false), BOOKS_PER_COURSE, `${c.id} off`);
    assert.equal(booksToPass(c.id), BOOKS_PER_COURSE, `${c.id} default`);
    assert.equal(booksToPass(c.id, true), c.id === FIRST_CLASS_COURSE_ID ? FIRST_CLASS_BOOKS : BOOKS_PER_COURSE, `${c.id} on`);
  }
  assert.equal(booksToPass(FIRST_CLASS_COURSE_ID, 1), BOOKS_PER_COURSE, 'only a real true turns it on');
  assert.equal(booksToPass(undefined, true), BOOKS_PER_COURSE);
});

test('cfg: off is null; the client accepts only the exact payload', () => {
  assert.equal(firstClassCfg(false), null);
  assert.equal(firstClassCfg(), null);
  assert.deepEqual(CFG, { courseId: 'geology-1', deptId: 'geology', books: 3 });
  assert.deepEqual(parseFirstClassCfg(CFG), CFG);
  assert.deepEqual(parseFirstClassCfg({ ...CFG, extra: 'x' }), CFG, 'unknown keys are dropped');
  for (const bad of [null, undefined, true, 'on', [], {}, { ...CFG, courseId: 'math-1' }, { ...CFG, deptId: 'math' },
    { ...CFG, books: 0 }, { ...CFG, books: 21 }, { ...CFG, books: 2.5 }, { ...CFG, books: '3' }]) {
    assert.equal(parseFirstClassCfg(bad), null, JSON.stringify(bad));
  }
  assert.equal(booksToPassFor('geology-1', CFG), 3);
  assert.equal(booksToPassFor('geology-1', null), BOOKS_PER_COURSE);
  assert.equal(booksToPassFor('math-1', CFG), BOOKS_PER_COURSE);
});

test('firstClassStep: off, attend, read, done', () => {
  assert.equal(firstClassStep({ cfg: null, held: 3 }).step, 'off');
  assert.deepEqual(firstClassStep({ cfg: CFG }), { step: 'attend', read: 0, need: 3, held: 0, lessons: 0 });
  assert.deepEqual(firstClassStep({ cfg: CFG, lessons: 1, held: 3 }), { step: 'read', read: 0, need: 3, held: 3, lessons: 1 });
  assert.deepEqual(firstClassStep({ cfg: CFG, lessons: 1, read: 2, held: 1 }), { step: 'read', read: 2, need: 3, held: 1, lessons: 1 });
  // the books are gone (destroyed) and the course is not passed: back to the building for another lesson
  assert.equal(firstClassStep({ cfg: CFG, lessons: 1, read: 1, held: 0 }).step, 'attend');
  assert.deepEqual(firstClassStep({ cfg: CFG, completed: ['geology-1'], read: 20, held: 2, lessons: 4 }), { step: 'done', read: 3, need: 3, held: 2, lessons: 4 });
  assert.equal(firstClassStep({ cfg: CFG, completed: new Set(['geology-1']) }).step, 'done');
  // junk in, zeros out
  assert.deepEqual(firstClassStep({ cfg: CFG, lessons: -1, read: 'x', held: NaN }), { step: 'attend', read: 0, need: 3, held: 0, lessons: 0 });
  assert.equal(firstClassStep({ cfg: CFG, read: 9 }).read, 3, 'never shows more than the need');
});

test('nextCredits: a new player sees GEOL 101 0/3 with the switch on and the catalogue order with it off', () => {
  const on = nextCredits({ cfg: CFG });
  assert.deepEqual(on, { courseId: 'geology-1', code: 'GEOL 101', title: 'Earth Sciences Foundations', read: 0, need: 3, credits: 3 });
  assert.equal(nextCreditsText(on), 'Next +3 cr: GEOL 101 0/3 books');
  const off = nextCredits({ cfg: null });
  assert.equal(off.courseId, EXPANDED_COURSES[0].id);
  assert.equal(off.need, BOOKS_PER_COURSE);
  assert.equal(nextCreditsText(off), `Next +3 cr: ${EXPANDED_COURSES[0].code} 0/20 books`);
  assert.equal(nextCreditsText(null), '');
});

test('nextCredits: the course nearest its pass wins; a passed first class gives way to the normal number', () => {
  assert.equal(nextCredits({ cfg: CFG, progress: { 'geology-1': 2 } }).read, 2);
  // 19/20 of MATH 126 (95%) is nearer than 2/3 of GEOL 101 (67%)
  assert.equal(nextCredits({ cfg: CFG, progress: { 'geology-1': 2, 'math-1': 19 } }).courseId, 'math-1');
  // 10/20 (50%) is not
  assert.equal(nextCredits({ cfg: CFG, progress: { 'geology-1': 2, 'math-1': 10 } }).courseId, 'geology-1');
  const after = nextCredits({ cfg: CFG, completed: ['geology-1'], progress: { 'geology-1': 3 } });
  assert.notEqual(after.courseId, 'geology-1');
  assert.equal(after.need, BOOKS_PER_COURSE, 'a second course needs the normal amount');
  assert.match(nextCreditsText(after), /^Next \+3 cr: [A-Z]+ \d+ 0\/20 books$/);
});

test('nextCredits: locked courses never show; a declared player sees only the plan; nothing open gives null', () => {
  const n = nextCredits({ cfg: CFG, progress: { 'geology-2': 15 } });
  assert.equal(n.courseId, 'geology-1', 'GEOL 211 is locked behind GEOL 101');
  const declared = nextCredits({ cfg: CFG, declared: true, enrolled: ['math-1', 'cse-1'], progress: { 'math-1': 4 } });
  assert.equal(declared.courseId, 'math-1');
  assert.equal(nextCredits({ cfg: CFG, declared: true, enrolled: [] }), null);
  assert.equal(nextCredits({ cfg: CFG, completed: EXPANDED_COURSES.map((c) => c.id) }), null);
  const base = nextCredits({ cfg: CFG, credits120: false });
  assert.equal(base.courseId, 'geology-1');
  assert.equal(base.code, '', 'the 36-course catalogue has no codes');
  assert.equal(nextCreditsText(base), 'Next +3 cr: 0/3 books');
});
