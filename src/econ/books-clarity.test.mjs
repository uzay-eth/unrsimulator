// Skill Book words the player can act on: the Read dialog states the rule and why a course is pre-selected, the passed
// toast names what the pass really paid, and a department with every course passed is said to be passed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fakeNet, fakeYear, econState, item } from './testkit.mjs';
import { setupDom, fire } from './testdom.mjs';
import { installEcon } from './install.js';
import { readResultText, readTargets, noTargetText } from './books.js';
import { coursesForDepartment } from '../../shared/academics.js';
import { BOOKS_PER_COURSE } from '../../shared/econ.js';

const C120 = { credits120: true };
const NURS = 'book.nursing';
const bars = (list) => list.map(([courseId, books, target]) => ({ courseId, books, target }));
const text = (el) => (el ? el.textContent : '');
const ALL_NURSING = coursesForDepartment('nursing', C120).map((c) => c.id);
const FOUR = [{ courseId: 'cse-1' }, { courseId: 'math-1' }, { courseId: 'english-1' }, { courseId: 'geology-1' }];

function boot({ year: yearInit = {}, net = fakeNet() } = {}) {
  const dom = setupDom();
  const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const year = fakeYear({ level: 6, department: null, holderKind: 'guest', credits120: true, ...yearInit });
  year.credits120Active = true;
  const toasts = [];
  const api = { academics: year, places: [], getPlayer: () => ({ x: 0, z: 0 }), guide: { setPin() {}, getPin: () => null, clearPin() {} }, isMobile: false };
  const ui = { showToast: (t) => toasts.push(t), update() {}, closeMap() {} };
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, api, ui, { doc: dom.doc, win: dom.win });
  net.recv({ t: 'econ_cfg', on: true });
  let rev = 0;
  const books = (patch) => net.recv(econState({ rev: ++rev, booksPerCourse: BOOKS_PER_COURSE, progress: {}, courses: [], guide: { done: true }, ...patch }));
  const dialog = () => dom.doc.querySelector('[data-win="econ-read"]');
  const open = () => { econ._.reader.open(econ._.client.state.items[0], () => econ._.client.state.items[0]); return dialog(); };
  return { dom, net, year, econ, toasts, books, dialog, open, client: econ._.client };
}

const why = (d) => [...d.querySelectorAll('.econ-read-why')].map((n) => `${n.parentNode.parentNode.getAttribute('data-course')}: ${n.textContent}`);
const two = (a, b) => ({
  items: [item(1, NURS, 0)],
  progress: { 'nursing-1': BOOKS_PER_COURSE, 'nursing-2': a, 'nursing-5': b },
  courses: bars([['nursing-2', a, true], ['nursing-5', b, true]]),
});

// ---------------------------------------------------------------- the rule, in the dialog

test('the Read dialog says under its title what a book does: 1 to a course, the books that pass it, 1 book used', () => {
  const b = boot();
  b.books({ items: [item(1, NURS, 0)], courses: bars([['nursing-1', 7, true]]), progress: { 'nursing-1': 7 } });
  const d = b.open();
  const body = d.querySelector('.mmo-win-body');
  assert.equal(text(body.children[0]), `Each book adds 1 to a Nursing course. ${BOOKS_PER_COURSE} books pass it. Uses 1 book.`);
  assert.deepEqual(why(d), [], 'one course: nothing to explain');
  b.econ.dispose();
});

test('with several courses the pre-selected one says "closest to passing" only when it has more books than every other', () => {
  const b = boot({ year: { coursesCompleted: ['nursing-1'] } });
  b.books(two(2, 5));
  let d = b.open();
  assert.deepEqual([...d.querySelectorAll('.econ-read-opt input')].filter((r) => r.checked).map((r) => r.value), ['nursing-5']);
  assert.deepEqual(why(d), ['nursing-5: Selected: closest to passing']);
  // a tie is settled by tier and course id: that is not being nearer to passing
  for (const n of [0, 5]) {
    b.books(two(n, n));
    d = b.open();
    assert.equal(d.querySelectorAll('.econ-read-opt input').length, 2);
    assert.deepEqual(why(d), [], `a tie at ${n}`);
  }
  b.econ.dispose();
});

test('a course with more books that cannot take this one keeps the "why" line off the next best', () => {
  // the server's list marks nursing-5 not readable now, though it has the most books: nursing-2 is not the nearest
  const state = { books: true, booksPerCourse: BOOKS_PER_COURSE, enrol: [], progress: { 'nursing-2': 3, 'nursing-5': 9 }, courses: bars([['nursing-2', 3, true], ['nursing-5', 9, false]]) };
  const r = readTargets(state, { declared: false, completed: ['nursing-1'], credits120: true }, 'nursing');
  assert.equal(r.def.courseId, 'nursing-2');
  assert.equal(r.closest, false);
});

// ---------------------------------------------------------------- what a pass paid

const passed = (entry) => ({ courseId: 'nursing-1', books: 20, booksPerCourse: 20, completed: [{ courseId: 'nursing-1', ...entry }] });

test('the passed toast names the credits, the XP, the Wolf Bucks and the Clothing Box the answer says were paid', () => {
  assert.equal(
    readResultText(passed({ credits: 3, xp: 100, reward: { silver: 100, boxes: 1 } }), C120),
    'Course passed: +3 credits, +100 XP, +100 Wolf Bucks, +1 Clothing Box (CHS 101).',
  );
});

test('the passed toast claims nothing the answer does not state: no reward field, capped XP, no Wolf Bucks room', () => {
  assert.equal(readResultText(passed({ credits: 3, xp: 100 }), C120), 'Course passed: +3 credits, +100 XP (CHS 101).', 'rewarded before, or an older server');
  assert.equal(readResultText(passed({ credits: 3, xp: 0 }), C120), 'Course passed: +3 credits (CHS 101).', 'XP capped to nothing');
  assert.equal(readResultText(passed({ credits: 3, xp: 40, reward: { silver: 0, boxes: 1 } }), C120), 'Course passed: +3 credits, +40 XP, +1 Clothing Box (CHS 101).');
  for (const reward of [null, true, 'all', { silver: '100', boxes: -1 }, { silver: 1.5 }]) {
    assert.equal(readResultText(passed({ credits: 3, xp: 0, reward }), C120), 'Course passed: +3 credits (CHS 101).', JSON.stringify(reward));
  }
  assert.equal(readResultText(passed({}), C120), 'Course passed (CHS 101).');
});

test('the toast says it for Read and for Use, and after a sign-in nothing of the last holder\'s pass is said', () => {
  const b = boot();
  b.books({ items: [item(1, NURS, 0)], courses: bars([['nursing-1', 19, true]]), progress: { 'nursing-1': 19 } });
  b.open();
  fire(b.dialog().querySelector('.econ-read-go'), 'click');
  const req = b.net.last().req;
  const answer = { t: 'econ_result', ok: true, kind: NURS, ...passed({ credits: 3, xp: 100, reward: { silver: 100, boxes: 1 } }) };
  b.net.recv({ ...answer, req });
  const want = 'Course passed: +3 credits, +100 XP, +100 Wolf Bucks, +1 Clothing Box (CHS 101).';
  assert.equal(b.toasts.at(-1), want);
  b.client.use(1, { slot: 0, kind: NURS });
  const use = b.net.last().req;
  b.net.recv({ ...answer, req: use });
  assert.equal(b.toasts.at(-1), want);
  // another holder: an answer that arrives late for the last one is not told
  b.client.use(1, { slot: 0, kind: NURS });
  const late = b.net.last().req;
  b.net.auth.account = { pid: 'p-next', name: 'Next' };
  b.net.emit('auth', { state: 'signed_in', account: b.net.auth.account });
  assert.equal(b.client.state, null, 'nothing is shown until the new holder\'s state comes');
  const n = b.toasts.length;
  b.net.recv({ ...answer, req: late });
  assert.equal(b.toasts.length, n);
  b.econ.dispose();
});

// ---------------------------------------------------------------- every course of the department passed

test('a full plan and every Nursing course passed: the dialog says they are passed, not "drop one"', () => {
  const b = boot({ year: { department: 'cse', coursesCompleted: ALL_NURSING } });
  b.books({ items: [item(1, NURS, 0)], enrol: FOUR, courses: [] });
  const d = b.open();
  assert.equal(text(d.querySelector('.econ-read-none')), 'You have passed every Nursing course. You can sell this book at the bookstore counter in the Joe.');
  assert.doesNotMatch(text(d), /plan is full|drop one|Enrol/i);
  assert.equal(d.querySelector('.econ-read-go'), null, 'the read stays refused');
  assert.ok(d.querySelector('.econ-read-joe'), 'an unbound book keeps Show the way');
  b.econ._.reader.close();
  b.econ._.reader.open({ ...b.client.state.items[0], bound: true }, () => b.client.state.items[0]);
  assert.equal(text(b.dialog().querySelector('.econ-read-none')), 'You have passed every Nursing course. This book is bound to you, so it cannot be sold.');
  assert.equal(b.dialog().querySelector('.econ-read-joe'), null);
  assert.equal(b.net.of('econ_read').length, 0);
  b.econ.dispose();
});

test('a full plan with a course of the department still to pass keeps the "plan is full" words', () => {
  const b = boot({ year: { department: 'cse', coursesCompleted: ALL_NURSING.slice(0, -1) } });
  b.books({ items: [item(1, NURS, 0)], enrol: FOUR, courses: [] });
  assert.equal(text(b.open().querySelector('.econ-read-none')), noTargetText('nursing', { planFull: true }));
  b.econ.dispose();
});

// ---------------------------------------------------------------- the Bag

const CSS = readFileSync(new URL('./econ.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

test('an empty Bag slot closes the panel colour\'s alpha: nothing behind the window shows in it', () => {
  const at = CSS.indexOf('@supports (color: rgb(from red r g b / 1))');
  assert.ok(at > CSS.indexOf('.econ-slot.is-empty { cursor: default'), 'after the fills it replaces');
  const block = CSS.slice(at, CSS.indexOf('\n}', at));
  for (const [sel, mix] of [['.econ-slot', 95], ['.econ-slot.is-empty', 97.5], ['.econ-slot:not(.is-empty):hover', 89]]) {
    assert.ok(block.includes(`${sel} { background: rgb(from color-mix(in srgb, var(--e-bg-hi) ${mix}%, #fff) r g b / 1); }`), sel);
  }
});

test('the locked page tab says it is locked in words: no drawn mark that reads as "||"', () => {
  const b = boot();
  b.books({ items: [], silver: 0, pages: 1 });
  b.econ.openInventory();
  const tab = b.econ._.inv._.pageBtns[1];
  assert.ok(tab.classList.contains('is-locked'));
  assert.equal(tab.textContent, 'Page II locked: 2,000 Wolf Bucks');
  assert.deepEqual([...tab.children].map((n) => n.className), ['econ-page-price'], 'words only');
  assert.doesNotMatch(CSS, /\.econ-lock\b/);
  b.econ.dispose();
});

test('a button that cannot be pressed is dimmed no further than its words can be read (4.5:1)', () => {
  const dim = Number(/\.econ-btn:disabled \{ opacity: ([\d.]+);/.exec(CSS)?.[1]);
  assert.ok(dim < 1, 'still looks off');
  // the button as it is painted: its words and its fill (white at .08 over the surface), all at the dimmed opacity, over
  // the panel (rgb 11 18 30, white behind it at .05) or a card in it (white at .04 over that)
  const over = (top, a, under) => under.map((u, i) => top[i] * a + u * (1 - a));
  const lum = (c) => c.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const white = [255, 255, 255], ink = [244, 247, 251];
  const panel = over([11, 18, 30], 0.95, white);
  for (const surface of [panel, over(white, 0.04, panel)]) {
    const fill = over(white, 0.08 * dim, surface);
    const words = over(ink, dim, surface);
    const ratio = (lum(words) + 0.05) / (lum(fill) + 0.05);
    assert.ok(ratio >= 4.5, `${ratio.toFixed(2)}:1 at ${dim}`);
  }
});

test('the open Bag says what a pass paid, first in its body, for Read and for Use; it goes with the next read, the Bag closing and another holder', () => {
  const b = boot();
  b.books({ items: [item(1, NURS, 0, { qty: 9 })], courses: bars([['nursing-1', 19, true]]), progress: { 'nursing-1': 19 } });
  b.econ.openInventory();
  const inv = b.econ._.inv;
  const note = () => { const n = inv.el.querySelector('.econ-paid'); return n.hidden ? null : n.textContent; };
  const want = 'Course passed: +3 credits, +100 XP, +100 Wolf Bucks, +1 Clothing Box (CHS 101).';
  const pass = (req) => b.net.recv({ t: 'econ_result', ok: true, req, kind: NURS, ...passed({ credits: 3, xp: 100, reward: { silver: 100, boxes: 1 } }) });
  const readIt = () => { b.open(); fire(b.dialog().querySelector('.econ-read-go'), 'click'); return b.net.last().req; };
  const useIt = () => { b.client.use(1, { slot: 0, kind: NURS }); return b.net.last().req; };
  assert.equal(note(), null);
  inv.el.querySelector('.econ-inv-body').scrollTop = 400;
  pass(readIt());
  assert.equal(note(), want);
  const body = inv.el.querySelector('.econ-inv-body');
  assert.equal(body.children[0].className, 'econ-paid', 'first in the scrolling body');
  assert.equal(body.scrollTop, 0);
  // a read that passes nothing takes it away
  b.net.recv({ t: 'econ_result', ok: true, req: useIt(), kind: NURS, courseId: 'nursing-2', books: 1, booksPerCourse: 20, completed: [] });
  assert.equal(note(), null);
  pass(useIt());
  assert.equal(note(), want);
  inv.close();
  b.econ.openInventory();
  assert.equal(note(), null, 'closing the Bag ends it');
  pass(useIt());
  b.net.auth.account = { pid: 'p-next', name: 'Next' };
  b.net.emit('auth', { state: 'signed_in', account: b.net.auth.account });
  assert.equal(note(), null, 'another holder sees none of it');
  b.econ.dispose();
});

test('a short, narrow landscape screen keeps the Bag wide enough for five slots, clear of a drawn joystick', async () => {
  const { cssRules, decl, evalLength } = await import('./csstest.mjs');
  const rules = cssRules(CSS);
  const base = rules.find((r) => !r.media && r.sel.startsWith('.econ-inv, .econ-confirm') && /--econ-joy:/.test(r.body));
  const room = rules.filter((r) => r.media?.includes('orientation: landscape') && r.media.includes('max-height: 520px'));
  const common = room.find((r) => /--econ-mid:/.test(r.body));
  const phone = room.find((r) => r.sel.includes('.compact.is-mobile .econ-inv') && /--econ-joy-edge:/.test(r.body));
  const bag = (vw, sal, touch) => {
    const vars = { '--sal': `${sal}px`, '--sar': `${sal}px`, '--econ-joy': decl(base.body, '--econ-joy'),
      '--econ-btn-col': decl(base.body, '--econ-btn-col'),
      '--econ-joy-edge': decl((touch && phone ? phone : common).body, '--econ-joy-edge') };
    const mid = evalLength(decl(common.body, '--econ-mid'), { vars, vw, vh: 390 });
    const width = Math.min(372, mid);
    return { width, left: vw - evalLength(vars['--econ-btn-col'], { vars, vw, vh: 390 }) - width };
  };
  // a desktop window draws no joystick
  for (const vw of [520, 640]) assert.ok(bag(vw, 0, false).width >= 232, `desktop ${vw}: ${bag(vw, 0, false).width} px`);
  // a phone: five slots from 640 px with 47 px side insets, and never over the joystick (it ends at sal + 134)
  for (const vw of [640, 700, 721]) assert.ok(bag(vw, 47, true).width >= 232, `phone ${vw}: ${bag(vw, 47, true).width} px`);
  for (const vw of [520, 640, 700]) assert.ok(bag(vw, 47, true).left >= 47 + 134, `phone ${vw}: starts at ${bag(vw, 47, true).left}`);
  // where five slots already fit, the panel keeps its place between the two control zones
  for (const [vw, sal] of [[844, 0], [844, 47], [667, 0]]) assert.equal(bag(vw, sal, true).width, Math.min(372, vw - 2 * sal - 230 - 176 - 16));
});
