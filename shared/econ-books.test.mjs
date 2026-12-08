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
