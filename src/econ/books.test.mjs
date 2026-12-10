// Skill Books toward courses: the Read dialog (one course, several, none, before the save), the degree plan bars, the
// first-time guide, the lesson books toast and the "lessons done" answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeNet, fakeYear, econState, item } from './testkit.mjs';
import { setupDom, fire } from './testdom.mjs';
import { installEcon } from './install.js';
import { renderPlan } from './character.js';
import { barText, readTargets, readResultText, lessonBooksText, noTargetText, bookHint, COUNTER_HINT, BOUND_HINT } from './books.js';
import { guideStep } from './guide.js';
import { ERROR_TEXT, errorText } from './errors.js';
import { BOOK_LOOP_TEXT, noCourseText } from '../../shared/econ.js';

const C120 = { credits120: true };
// the server's bar list: every course of the catalogue with its books, target = readable now
const bars = (list) => list.map(([courseId, books, target]) => ({ courseId, books, target }));
const yv = (patch = {}) => ({ declared: false, deptId: null, completed: [], credits120: true, ...patch });
const booksState = (patch = {}) => ({ ...econState(), books: true, booksPerCourse: 20, progress: {}, courses: [], guide: { done: false }, ...patch });

function boot({ year: yearInit = {}, mobile = false } = {}) {
  const dom = setupDom();
  const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const net = fakeNet();
  const year = fakeYear({ level: 6, department: null, holderKind: 'guest', credits120: true, ...yearInit });
  year.credits120Active = true;
  const toasts = [];
  const pins = [];
  const api = { academics: year, places: [], getPlayer: () => ({ x: 0, z: 0 }), guide: { setPin(p) { pins.push(p); }, getPin: () => pins.at(-1) || null, clearPin() { pins.length = 0; } }, isMobile: mobile };
  const ui = { showToast: (t) => toasts.push(t), update() {}, closeMap() {} };
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, api, ui, { doc: dom.doc, win: dom.win });
  net.recv({ t: 'econ_cfg', on: true });
  let rev = 0;
  const state = (patch) => net.recv(econState({ rev: ++rev, ...patch }));
  const books = (patch) => state({ booksPerCourse: 20, progress: {}, courses: [], guide: { done: false }, ...patch });
  const dialog = () => dom.doc.querySelector('[data-win="econ-read"]');
  return { dom, net, year, econ, toasts, pins, state, books, dialog, reader: econ._.reader, guide: econ._.guide, client: econ._.client };
}

const NURS = 'book.nursing';
const text = (el) => (el ? el.textContent : '');

// ---------------------------------------------------------------- which courses a book can be read for

test('no course is offered before this holder\'s save with its bar list and YEAR\'s view have come', () => {
  assert.equal(readTargets(null, yv(), 'nursing').ready, false);
  assert.equal(readTargets({ ...econState(), books: false }, yv(), 'nursing').ready, false, 'a save without the bar list');
  assert.equal(readTargets(booksState({ courses: bars([['nursing-1', 0, true]]) }), null, 'nursing').ready, false, 'YEAR not ready');
  assert.equal(readTargets(booksState({ courses: bars([['nursing-1', 0, true]]) }), yv(), 'nope').ready, false, 'an unknown department');
});

test('an undeclared player can read for every course whose prerequisite is passed, and never for a passed course', () => {
  const s = booksState({ progress: { 'nursing-1': 7 }, courses: bars([['nursing-1', 7, true], ['nursing-5', 0, false], ['nursing-2', 0, false]]) });
  const r = readTargets(s, yv(), 'nursing');
  assert.deepEqual(r.targets.map((t) => t.courseId), ['nursing-1'], 'the locked courses are not offered');
  assert.equal(r.def.courseId, 'nursing-1');
  assert.equal(r.def.books, 7);
  const passed = booksState({ progress: { 'nursing-1': 20, 'nursing-2': 3 }, courses: bars([['nursing-1', 20, false], ['nursing-5', 0, true], ['nursing-2', 3, true]]) });
  const r2 = readTargets(passed, yv({ completed: ['nursing-1'] }), 'nursing');
  assert.deepEqual(r2.targets.map((t) => t.courseId), ['nursing-2', 'nursing-5'], 'the most books first');
  assert.equal(r2.def.courseId, 'nursing-2');
});

test('a declared player reads only for the courses on the plan; a full plan of other courses says so', () => {
  const s = booksState({ enrol: [{ courseId: 'nursing-1' }], courses: bars([['nursing-1', 2, true], ['nursing-5', 0, false]]) });
  const r = readTargets(s, yv({ declared: true, deptId: 'nursing' }), 'nursing');
  assert.deepEqual(r.targets.map((t) => t.courseId), ['nursing-1']);
  const full = booksState({ enrol: ['cse-1', 'cse-2', 'english-1', 'math-1'].map((courseId) => ({ courseId })), courses: bars([['nursing-1', 0, false]]) });
  const rf = readTargets(full, yv({ declared: true, deptId: 'cse' }), 'nursing');
  assert.equal(rf.targets.length, 0);
  assert.equal(rf.planFull, true);
  assert.match(noTargetText('nursing', { planFull: true }), /^Your plan is full \(4 courses\): drop one to read Nursing books\.$/);
});

test('the server\'s bar list decides: a course it marks not readable is never offered', () => {
  const s = booksState({ courses: bars([['nursing-1', 0, false]]) });
  const r = readTargets(s, yv(), 'nursing');
  assert.equal(r.ready, true);
  assert.equal(r.targets.length, 0);
  assert.equal(r.def, null);
});

test('a course with 20 books read is never offered again', () => {
  const s = booksState({ progress: { 'nursing-1': 20 }, courses: bars([['nursing-1', 20, true]]) });
  assert.equal(readTargets(s, yv(), 'nursing').targets.length, 0);
});

test('bar and answer texts', () => {
  assert.equal(barText('NURS 101', 7, 20), 'NURS 101 · Books read 7 / 20');
  assert.equal(barText('NURS 101', 7, 20, 8), 'NURS 101 · Books read 7 → 8 / 20');
  assert.equal(readResultText({ courseId: 'nursing-1', books: 8, booksPerCourse: 20 }, C120), 'CHS 101 · Books read 8 / 20.');
  assert.equal(
    readResultText({ courseId: 'nursing-1', books: 20, booksPerCourse: 20, completed: [{ courseId: 'nursing-1', credits: 3 }] }, C120),
    'Course passed: +3 credits (CHS 101).',
    'the passed moment names the credits the server gave, not the full bar',
  );
  assert.equal(readResultText({}, C120), null);
});

test('a book\'s tooltip line: its course bar, else the counter, else (bound) that it stays', () => {
  const s = booksState({ progress: { 'nursing-1': 4 }, courses: bars([['nursing-1', 4, true]]) });
  assert.equal(bookHint(s, yv(), item(1, NURS, 0)), 'CHS 101 · Books read 4 / 20');
  const none = booksState({ courses: bars([['nursing-1', 0, false]]) });
  assert.equal(bookHint(none, yv(), item(1, NURS, 0)), COUNTER_HINT);
  assert.equal(COUNTER_HINT, 'Sell at the bookstore counter in the Joe: 8 Wolf Bucks (6 a day)');
  assert.equal(bookHint(none, yv(), item(1, NURS, 0, { bound: true })), BOUND_HINT);
  assert.equal(bookHint(null, yv(), item(1, NURS, 0)), null, 'nothing before the save');
});

test('the lesson books toast', () => {
  assert.equal(lessonBooksText({ kind: 'book.geology', courseId: 'geology-1' }, C120), '+3 Geology Skill Books. Read them to fill your GEOL 101 bar.', 'the books\' own short name');
  assert.equal(lessonBooksText({ kind: NURS, courseId: 'nursing-1' }, C120), '+3 Nursing Skill Books. Read them to fill your CHS 101 bar.');
  assert.equal(
    lessonBooksText({ kind: NURS, courseId: 'nursing-1', enrolled: 'nursing-1' }, C120),
    '+3 Nursing Skill Books. Read them to fill your CHS 101 bar. CHS 101 is on your degree plan now.',
  );
});

test('every answer to a read has plain text', () => {
  const opts = { deptId: 'nursing', courseId: 'nursing-1', kind: NURS, credits120: true };
  for (const code of ['no_course', 'not_target', 'course_full', 'no_item', 'bad_args', 'visitor', 'bound', 'retired', 'rate']) {
    const t = errorText(code, opts);
    assert.ok(typeof t === 'string' && t.length > 8 && !/undefined|null|\[object/.test(t), `${code}: ${t}`);
  }
  assert.equal(errorText('no_course', opts), noCourseText('nursing'));
  assert.match(errorText('no_course', { ...opts, full: true }), /^Your plan is full \(4 courses\)/);
  assert.match(errorText('not_target', opts), /CHS 101/);
  assert.match(errorText('course_full', opts), /CHS 101/);
  assert.equal(ERROR_TEXT.lessons_done, 'Lessons done. Read Skill Books to finish the course.');
});

test('no text says "class pass" any more', () => {
  const all = [BOOK_LOOP_TEXT, COUNTER_HINT, BOUND_HINT, noCourseText('nursing'), ...Object.values(ERROR_TEXT)].join('\n');
  assert.doesNotMatch(all, /class pass/i);
});

// ---------------------------------------------------------------- the Read dialog

test('one course: the dialog shows the bar after this book, and Read sends one econ_read for it', () => {
  const b = boot();
  b.books({ items: [item(11, NURS, 0)], progress: { 'nursing-1': 7 }, courses: bars([['nursing-1', 7, true]]) });
  b.reader.open(b.client.state.items[0], () => b.client.state.items[0]);
  const d = b.dialog();
  assert.ok(d, 'the dialog opened');
  assert.equal(text(d.querySelector('.econ-read-line')), 'CHS 101 · Books read 7 → 8 / 20');
  assert.equal(d.querySelectorAll('.econ-read-opt input').length, 0, 'no choice for one course');
  const go = d.querySelector('.econ-read-go');
  fire(go, 'click');
  fire(go, 'click');
  const reads = b.net.of('econ_read');
  assert.equal(reads.length, 1, 'one send per confirm');
  assert.equal(reads[0].itemId, 11);
  assert.equal(reads[0].courseId, 'nursing-1');
  assert.equal(b.dialog(), null, 'the dialog closed');
  b.econ.dispose();
});

test('several courses: the default is the one with the most books, and the course picked is the one sent', () => {
  const b = boot();
  b.books({ items: [item(12, NURS, 0)], progress: { 'nursing-1': 20, 'nursing-2': 5 }, courses: bars([['nursing-1', 20, false], ['nursing-5', 1, true], ['nursing-2', 5, true]]) });
  b.year.set({ coursesCompleted: ['nursing-1'] });
  b.reader.open(b.client.state.items[0], () => b.client.state.items[0]);
  const radios = [...b.dialog().querySelectorAll('.econ-read-opt input')];
  assert.deepEqual(radios.map((r) => r.value), ['nursing-2', 'nursing-5']);
  assert.deepEqual(radios.map((r) => r.checked), [true, false], 'the default is checked');
  radios[1].checked = true;
  fire(radios[1], 'change');
  fire(b.dialog().querySelector('.econ-read-go'), 'click');
  const reads = b.net.of('econ_read');
  assert.equal(reads.length, 1);
  assert.equal(reads[0].courseId, 'nursing-5');
  b.econ.dispose();
});

test('no course: the reason, no Read button, and the way to the counter for a book that can be sold', () => {
  const b = boot();
  b.books({ items: [item(13, NURS, 0)], courses: bars([['nursing-1', 0, false]]) });
  b.reader.open(b.client.state.items[0], () => b.client.state.items[0]);
  const d = b.dialog();
  assert.equal(text(d.querySelector('.econ-read-none')), noCourseText('nursing'));
  assert.equal(d.querySelector('.econ-read-go'), null, 'no Read button');
  assert.ok(d.querySelector('.econ-read-joe'), 'Show the way');
  b.reader.close();
  b.reader.open({ ...b.client.state.items[0], bound: true }, () => b.client.state.items[0]);
  assert.equal(b.dialog().querySelector('.econ-read-joe'), null, 'a bound book is not shown the way to sell it');
  assert.match(text(b.dialog().querySelector('.econ-read-none')), /bound to you, so it cannot be sold/);
  assert.equal(b.net.of('econ_read').length, 0);
  b.econ.dispose();
});

test('before the save has its bar list: "Loading your save…", no Read button', () => {
  const b = boot();
  b.state({ items: [item(14, NURS, 0)] }); // a save without the book fields
  b.reader.open(b.client.state.items[0], () => b.client.state.items[0]);
  assert.match(text(b.dialog()), /Loading your save/);
  assert.equal(b.dialog().querySelector('.econ-read-go'), null);
  b.econ.dispose();
});

test('Read checks again: a book gone, or a course no longer open, sends nothing and says why', () => {
  const b = boot();
  b.books({ items: [item(15, NURS, 0)], courses: bars([['nursing-1', 3, true]]), progress: { 'nursing-1': 3 } });
  b.reader.open(b.client.state.items[0], () => null);
  fire(b.dialog().querySelector('.econ-read-go'), 'click');
  assert.equal(b.net.of('econ_read').length, 0);
  assert.equal(b.toasts.at(-1), errorText('no_item'));
  b.reader.open(b.client.state.items[0], () => b.client.state.items[0]);
  b.books({ items: [item(15, NURS, 0)], courses: bars([['nursing-1', 3, false]]), progress: { 'nursing-1': 3 } });
  fire(b.dialog().querySelector('.econ-read-go'), 'click');
  assert.equal(b.net.of('econ_read').length, 0);
  assert.match(b.toasts.at(-1), /CHS 101/);
  b.econ.dispose();
});

test('the read\'s answer is toasted: the bar, then "Course passed: +3 credits" when it passed one', () => {
  const b = boot();
  b.books({ items: [item(16, NURS, 0)], courses: bars([['nursing-1', 19, true]]), progress: { 'nursing-1': 19 } });
  b.reader.open(b.client.state.items[0], () => b.client.state.items[0]);
  fire(b.dialog().querySelector('.econ-read-go'), 'click');
  const req = b.net.last().req;
  b.net.recv({ t: 'econ_result', req, ok: true, courseId: 'nursing-1', books: 20, booksPerCourse: 20, completed: [{ courseId: 'nursing-1', credits: 3 }] });
  assert.equal(b.toasts.at(-1), 'Course passed: +3 credits (CHS 101).');
  b.econ.dispose();
});

test('signing in closes the Read dialog, and a guide step pressed for the last holder is forgotten', () => {
  const b = boot({ year: { holderKind: 'guest' } });
  b.books({ items: [item(17, NURS, 0)], courses: bars([['nursing-1', 0, true]]) });
  b.reader.open(b.client.state.items[0], () => b.client.state.items[0]);
  b.guide.end(); // Skip pressed by the visitor
  assert.ok(b.dialog());
  b.net.auth.account = { pid: 'p1', name: 'A' }; b.net.emit('auth', { state: 'signed_in' }); b.year.set({ holderKind: 'account' });
  assert.equal(b.dialog(), null, 'the dialog closed');
  assert.equal(b.guide.ended, false, 'the new holder starts the guide afresh');
  b.econ.dispose();
});

// ---------------------------------------------------------------- the guide

test('guide steps: the books come, the Bag, the chest, the read, the bar', () => {
  const chest = booksState({ items: [item(1, 'chest.book', 0)] });
  const book = booksState({ items: [item(2, NURS, 0)], courses: bars([['nursing-1', 0, true]]) });
  assert.equal(guideStep({ state: booksState(), yv: yv() }), null, 'nothing yet: no guide');
  assert.equal(guideStep({ state: chest, yv: yv() }).n, 1);
  assert.equal(guideStep({ state: chest, yv: yv(), intro: true }).n, 2);
  assert.equal(guideStep({ state: chest, yv: yv(), bagOpen: true }).n, 3);
  const s4 = guideStep({ state: book, yv: yv(), bagOpen: true });
  assert.equal(s4.n, 4);
  assert.equal(s4.line, 'CHS 101 · Books read 0 → 1 / 20');
  const s5 = guideStep({ state: book, yv: yv(), lastRead: { courseId: 'nursing-1', books: 1 } });
  assert.equal(s5.n, 5);
  assert.equal(s5.line, 'CHS 101 · Books read 1 / 20');
  assert.equal(s5.act, 'done');
  assert.equal(guideStep({ state: { ...book, progress: { 'nursing-1': 2 } }, yv: yv() }).n, 5, 'a read before this page');
  assert.equal(guideStep({ state: { ...book, guide: { done: true } }, yv: yv() }), null, 'the server says done');
  assert.equal(guideStep({ state: book, yv: yv(), ended: true }), null, 'Done or Skip pressed');
  assert.equal(guideStep({ state: { ...book, books: false }, yv: yv() }), null, 'no guide without the bar list');
  assert.equal(guideStep({ state: { ...book, student: false }, yv: yv() }), null, 'not for visitors');
});

test('the guide in the HUD: Skip ends it and sends econ_guide_done once; it never takes the focus', () => {
  const b = boot();
  b.books({ items: [item(21, 'chest.book', 0)] });
  b.guide.render();
  const host = b.econ._.dock.col.querySelector('.econ-guide-host');
  assert.equal(host.hidden, false);
  assert.equal(host.querySelector('[data-guide-step]').getAttribute('data-guide-step'), '1');
  assert.notEqual(b.dom.doc.activeElement, host.querySelector('.econ-guide-skip'));
  fire(host.querySelector('.econ-guide-skip'), 'click');
  b.guide.render();
  b.guide.end();
  assert.equal(b.net.of('econ_guide_done').length, 1, 'sent once');
  assert.equal(host.hidden, true);
  b.econ.dispose();
});

test('the guide steps along: Next, then Open Bag, then the Bag\'s own copy', () => {
  const b = boot();
  b.books({ items: [item(22, 'chest.book', 0)] });
  b.guide.render();
  const host = b.econ._.dock.col.querySelector('.econ-guide-host');
  fire(host.querySelector('.econ-guide-next'), 'click');
  assert.equal(host.querySelector('[data-guide-step]').getAttribute('data-guide-step'), '2');
  fire(host.querySelector('.econ-guide-bag'), 'click');
  b.guide.render();
  assert.equal(host.hidden, true, 'the HUD copy steps aside');
  const inBag = b.dom.doc.querySelector('.econ-guide-host .econ-guide') || b.econ._.inv.guideHost.querySelector('.econ-guide');
  assert.ok(inBag, 'the Bag shows the step');
  assert.equal(inBag.getAttribute('data-guide-step'), '3');
  b.econ.dispose();
});

test('the server\'s guide.done ends the guide without a send', () => {
  const b = boot();
  b.books({ items: [item(23, 'chest.book', 0)] });
  b.guide.render();
  b.books({ items: [item(23, 'chest.book', 0)], guide: { done: true } });
  b.guide.render();
  assert.equal(b.econ._.dock.col.querySelector('.econ-guide-host').hidden, true);
  assert.equal(b.net.of('econ_guide_done').length, 0);
  b.econ.dispose();
});

test('a save that says nothing of the guide counts as done (no guide shown)', () => {
  const b = boot();
  b.state({ booksPerCourse: 20, progress: {}, courses: [], items: [item(24, 'chest.book', 0)] });
  b.guide.render();
  assert.equal(b.econ._.dock.col.querySelector('.econ-guide-host').hidden, true);
  b.econ.dispose();
});

// ---------------------------------------------------------------- the lesson books toast and "lessons done"

test('lesson books: the first value is a baseline, a new grant toasts once', () => {
  const b = boot();
  const lesson = (id, extra = {}) => ({ id, kind: NURS, courseId: 'nursing-1', ...extra });
  b.books({ lastLessonBooks: lesson(40) });
  assert.equal(b.toasts.filter((t) => t.startsWith('+3 ')).length, 0, 'no toast on load');
  b.books({ lastLessonBooks: lesson(40) });
  b.books({ lastLessonBooks: lesson(41, { enrolled: 'nursing-1' }) });
  b.books({ lastLessonBooks: lesson(41, { enrolled: 'nursing-1' }) });
  const told = b.toasts.filter((t) => t.startsWith('+3 '));
  assert.deepEqual(told, ['+3 Nursing Skill Books. Read them to fill your CHS 101 bar. CHS 101 is on your degree plan now.']);
  b.econ.dispose();
});

test('lesson books: a reload never toasts an old grant', () => {
  const a = boot();
  a.books({ lastLessonBooks: { id: 7, kind: NURS, courseId: 'nursing-1' } });
  a.econ.dispose();
  const b = boot();
  b.books({ lastLessonBooks: { id: 7, kind: NURS, courseId: 'nursing-1' } });
  assert.equal(b.toasts.filter((t) => t.startsWith('+3 ')).length, 0);
  b.econ.dispose();
});

test('lesson books: a reconnect takes a new baseline', () => {
  const b = boot();
  b.books({ lastLessonBooks: { id: 50, kind: NURS, courseId: 'nursing-1' } });
  b.net.state = 'closed'; b.net.emit('state', 'closed');
  b.net.state = 'online'; b.net.emit('state', 'online');
  b.books({ lastLessonBooks: { id: 52, kind: NURS, courseId: 'nursing-1' } });
  assert.equal(b.toasts.filter((t) => t.startsWith('+3 ')).length, 0, 'a grant made while away shows only in the bar');
  b.books({ lastLessonBooks: { id: 53, kind: NURS, courseId: 'nursing-1' } });
  assert.equal(b.toasts.filter((t) => t.startsWith('+3 ')).length, 1);
  b.econ.dispose();
});

test('"lessons done" from YEAR is told in plain words', () => {
  const b = boot();
  b.books({});
  b.year.error({ code: 'lessons_done', deptId: 'nursing', courseId: 'nursing-1' });
  assert.equal(b.toasts.at(-1), 'Lessons done. Read Skill Books to finish the course.');
  b.econ.dispose();
});

// ---------------------------------------------------------------- the degree plan bars

function plan(year, state) {
  const dom = setupDom();
  const host = dom.el('div');
  dom.doc.body.append(host);
  const m = renderPlan(host, { year: { credits120: true, coursesCompleted: [], ...year }, state });
  const rows = [...host.querySelectorAll('.econ-course')].map((r) => ({
    id: r.getAttribute('data-course'),
    cls: r.className,
    text: r.textContent,
    bar: r.querySelector('.econ-bookbar')?.getAttribute('aria-valuenow') ?? null,
  }));
  return { m, host, rows, row: (id) => rows.find((r) => r.id === id) };
}

test('no major: a bar for every course the server lists, the locked ones dimmed with why, the passed ones last', () => {
  const st = booksState({ progress: { 'nursing-2': 7 }, courses: bars([['nursing-1', 0, false], ['nursing-2', 7, true], ['nursing-5', 0, true], ['nursing-6', 0, false]]) });
  const p = plan({ department: null, coursesCompleted: ['nursing-1'] }, st);
  assert.ok(p.m, 'the section shows');
  assert.equal(p.host.querySelector('.econ-plan-loop')?.textContent, BOOK_LOOP_TEXT, 'the loop is said at the top');
  assert.deepEqual(p.rows.map((r) => r.id), ['nursing-2', 'nursing-5', 'nursing-6', 'nursing-1'], 'started first, passed last');
  assert.match(p.row('nursing-2').text, /^NURS 300.*Books read 7 \/ 20/);
  assert.equal(p.row('nursing-2').bar, '7');
  assert.match(p.row('nursing-6').cls, /is-dim/);
  assert.match(p.row('nursing-6').text, /Needs NURS 300 first/);
  assert.match(p.row('nursing-1').text, /Passed/);
  assert.equal(p.row('nursing-1').bar, null, 'a passed course has no bar');
});

test('no major and no bar list yet: no bars (the section waits)', () => {
  const p = plan({ department: null }, { ...econState(), books: false });
  assert.equal(p.m, null);
  assert.equal(p.rows.length, 0);
});

test('a major: each enrolled course has its bar; a course off the plan with books read is dimmed, "Not on your plan"', () => {
  const st = booksState({ enrol: [{ courseId: 'nursing-1' }], progress: { 'nursing-1': 7, 'cse-1': 2 }, courses: bars([['nursing-1', 7, true], ['cse-1', 2, false]]) });
  const p = plan({ department: 'nursing' }, st);
  assert.match(p.row('nursing-1').text, /^CHS 101.*Books read 7 \/ 20/);
  assert.equal(p.row('nursing-1').bar, '7');
  assert.match(p.row('cse-1').cls, /is-dim/);
  assert.match(p.row('cse-1').text, /Not on your plan/);
  assert.equal(p.host.querySelector('.econ-plan-loop')?.textContent, BOOK_LOOP_TEXT);
});

test('a major, before the bar list: the plan shows, with no bars and no loop line', () => {
  const p = plan({ department: 'nursing' }, { ...econState(), enrol: [{ courseId: 'nursing-1' }] });
  assert.ok(p.m);
  assert.equal(p.host.querySelector('.econ-bookbar'), null);
  assert.equal(p.host.querySelector('.econ-plan-loop'), null);
});

test('a passed course says "Passed" and nothing about sessions or passes', () => {
  const p = plan({ department: 'nursing', coursesCompleted: ['nursing-1'] }, booksState({ courses: bars([['nursing-1', 20, false]]) }));
  assert.match(p.row('nursing-1').text, /Passed/);
  assert.doesNotMatch(p.host.textContent, /class pass|sessions? left/i);
});

test('the guide card in the HUD reads the panel tokens: its host is in the token rule', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('./econ.css', import.meta.url), 'utf8');
  const rule = css.split('}').find((r) => r.includes('--e-bg:'));
  const sel = rule.slice(0, rule.indexOf('{')).split('*/').pop();
  assert.ok(sel.split(',').map((s) => s.trim()).includes('.econ-guide-host'), sel);
  assert.match(css, /\.econ-guide \{[^}]*background: var\(--e-bg\)/);
});

test('YEAR\'s session-and-quest wording has a books variant, and each sits behind the compile-time ECON check', async () => {
  const { readFileSync } = await import('node:fs');
  const read = (p) => readFileSync(new URL('../year/academics/' + p, import.meta.url), 'utf8');
  const GATE = 'ECON_BUILD';
  const near = (src, needle) => {
    const i = src.indexOf(needle);
    assert.ok(i > 0, needle);
    return src.slice(Math.max(0, i - 900), i).includes(GATE);
  };
  const slot = read('character-slot.js'), dep = read('declare-ui.js'), cg = read('class-game/ui.js');
  for (const [src, needle] of [
    [slot, 'Skill Books read = +${COURSE_CREDITS} cr each) for'],
    [slot, 'Skill Books read = +${COURSE_CREDITS} cr once each). Reach Level'],
    [slot, "and Skill Books. Credits (+${COURSE_CREDITS} cr per course) come at"],
    [slot, "if (!(" + GATE + ' && econPlanActive) && inProgress.length > 0)'],
    [dep, 'cr at ${booksNeed(c.id, client.firstClass, api.econ.state?.booksPerCourse || 20)} Skill Books read'],
    [dep, 'Read Skill Books for your courses:'],
    [dep, "!(" + GATE + ' && api?.econ?.active) && left > 0 ? '],
    [dep, '? `Optional quest: ${infoCourse.quest.title}`'],
    [dep, '(optional: ${infoCourse.course.title} passes at ${booksNeed(infoCourse.course.id, client.firstClass, api.econ.state?.booksPerCourse || 20)} Skill Books read)'],
    [cg, 'Read Skill Books to finish this course:'],
  ]) assert.ok(src.includes(needle) && (needle.includes(GATE) || near(src, needle)), needle);
});

test('ECON_BUILD is off under Node, and YEAR\'s folded files take it from src/econ instead of reading import.meta.env', async () => {
  const { readFileSync } = await import('node:fs');
  const { ECON_BUILD } = await import('./build-flag.js');
  assert.equal(ECON_BUILD, false);
  for (const [p, rel] of [['character-slot.js', '../../econ/build-flag.js'], ['declare-ui.js', '../../econ/build-flag.js'], ['class-game/ui.js', '../../../econ/build-flag.js']]) {
    const src = readFileSync(new URL('../year/academics/' + p, import.meta.url), 'utf8');
    assert.ok(src.includes(`import { ECON_BUILD } from '${rel}';`), p);
    assert.ok(!src.includes('VITE_ECON'), p);
  }
});
