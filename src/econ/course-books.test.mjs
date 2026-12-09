// Course Skill Books on the client: the Bag names each book's course and says whether it reads now, the Read dialog of a
// course book has no choice, department books are wildcards, the guide and help say the new loop, and the Market finds
// books by course and trades only at the Market board (one shared place entry).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fakeNet, fakeYear, econState, item, AT_BOARD } from './testkit.mjs';
import { setupDom, fire } from './testdom.mjs';
import { installEcon } from './install.js';
import { createLayers } from './layers.js';
import { installMarket } from './market-install.js';
import { searchBooks, searchLine, KEPT_TEXT } from './market.js';
import { normQuery, queryKey } from './client.js';
import { bookLines, courseBookView, lessonBooksText, yearView } from './books.js';
import { guideStep } from './guide.js';
import { errorText } from './errors.js';
import { itemInfo } from './model.js';
import { BOOKS_PER_COURSE, BOOK_LOOP_TEXT, BOOK_SELL_HINT, MARKET, MARKET_AWAY_TEXT, MARKET_PLACE, courseBookId } from '../../shared/econ.js';

const LIVE = [];
test.after(() => { for (const e of LIVE.splice(0)) { try { e.dispose(); } catch {} } });

// MATH 126 = math-1, MATH 181 = math-5 (prerequisite math-1), NURS 300 = nursing-2 (120-credit catalogue)
const M126 = 'book.math-1', M181 = 'book.math-5', N300 = 'book.nursing-2';

function boot({ year: yearInit = {}, market = false, player = () => AT_BOARD } = {}) {
  const dom = setupDom();
  const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const net = fakeNet();
  const year = fakeYear({ level: 6, department: 'math', holderKind: 'guest', credits120: true, ...yearInit });
  year.credits120Active = true;
  const toasts = [];
  const pins = [];
  const api = { academics: year, places: [{ name: MARKET_PLACE.name, x: MARKET_PLACE.x, z: MARKET_PLACE.z }], getPlayer: player, guide: { setPin: (p) => pins.push(p), getPin: () => pins.at(-1) || null, clearPin() { pins.length = 0; } }, isMobile: false };
  const ui = { showToast: (t) => toasts.push(t), update() {}, closeMap() {} };
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, api, ui, { doc: dom.doc, win: dom.win, ...(market ? { loadMarket: () => import('./market-install.js') } : {}) });
  LIVE.push(econ);
  net.recv({ t: 'econ_cfg', on: true, market: market ? 'on' : false });
  let rev = 0;
  const send = (patch = {}) => net.recv(econState({
    rev: ++rev, booksPerCourse: BOOKS_PER_COURSE, guide: { done: true }, mkt: { canList: true },
    caps: { bonusLeft: 3, counterLeft: 6, taskReadyAt: 0, listingsLeft: 10 }, ...patch,
  }));
  return { dom, hud, net, year, econ, toasts, pins, send, client: econ._.client, inv: econ._.inv, ui };
}

// declared Math with MATH 126 and MATH 181 on the plan; MATH 126 passed, so MATH 181 reads; MATH 285 (math-2) is off it
const DECLARED = {
  enrol: [{ courseId: 'math-5' }, { courseId: 'math-3' }],
  progress: { 'math-5': 7 },
  courses: [{ courseId: 'math-5', books: 7, target: true }, { courseId: 'math-3', books: 0, target: false }],
};

test('the Bag shows each Skill Book\'s course code on its slot, and "Any" on a department book (a wildcard)', () => {
  const k = boot({ year: { coursesCompleted: ['math-1'] } });
  k.send({ ...DECLARED, items: [item(1, M181, 0, { qty: 3 }), item(2, 'book.math', 1), item(3, N300, 2)] });
  k.inv.open();
  const tag = (i) => k.inv._.slotEls[i].querySelector('.econ-book-tag');
  assert.equal(tag(0).textContent, 'MATH 181');
  assert.equal(tag(1).textContent, 'Any');
  assert.ok(tag(1).classList.contains('is-wild'));
  assert.equal(tag(2).textContent, 'NURS 300');
  assert.equal(itemInfo('book.math').does, 'Wildcard: +1 book read for any Mathematics & Statistics course');
  assert.equal(itemInfo(M181).does, 'Read: +1 book read for MATH 181');
});

test('a course book\'s tooltip: its course, books read x / 20, and "Read for" it or why not plus where it can go', () => {
  const k = boot({ year: { coursesCompleted: ['math-1'] } });
  k.send({ ...DECLARED, items: [item(1, M181, 0), item(2, M126, 1), item(3, 'book.math-2', 2), item(4, N300, 3, { bound: true })] });
  const st = k.client.state, yv = yearView(k.year);
  const txt = (kind, extra = {}) => bookLines(st, yv, { kind, ...extra }).map((l) => l.text);
  assert.deepEqual(txt(M181), [`MATH 181 · ${courseBookView(st, yv, M181).title}`, 'Books read 7 / 20', 'Read for MATH 181']);
  const passed = txt(M126);
  assert.equal(passed[1], 'Books read 0 / 20');
  assert.equal(passed[2], `You have passed MATH 126 already. ${BOOK_SELL_HINT}`);
  assert.match(txt('book.math-2')[2], /^STAT 152 is not on your degree plan\. Sell it at the counter or trade it in the Market\.$/);
  // bound (a lesson's book): it cannot be sold, so the line says that instead
  assert.equal(txt(N300, { bound: true })[2], 'Pass CHS 101 first to read this. Bound to you: it cannot be sold.');
  // the slot's tooltip carries the same lines
  k.inv.open();
  fire(k.inv._.slotEls[0], 'pointermove', { clientX: 5, clientY: 5 });
  fire(k.inv._.slotEls[0], 'pointerover', { clientX: 6, clientY: 6 });
  fire(k.inv._.slotEls[0], 'pointermove', { clientX: 8, clientY: 8 });
  const tip = k.inv._.tip;
  if (!tip.hidden) {
    assert.match(tip.textContent, /Books read 7 \/ 20/);
    assert.match(tip.textContent, /Read for MATH 181/);
  }
  // a finger has no tooltip: the action bar says it
  k.inv._.select(1);
  assert.match(k.inv._.act.textContent, /Books read 0 \/ 20 · You have passed MATH 126 already\. Sell it at the counter or trade it in the Market\./);
});

test('a tooltip that would run off the top of the screen opens under the slot instead, all of it on screen', () => {
  const k = boot({ year: { coursesCompleted: ['math-1'] } });
  k.send({ ...DECLARED, items: [item(1, M126, 0, { qty: 2 }), item(2, M181, 1)] });
  k.inv.open();
  k.dom.win.innerHeight = 900;
  const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top });
  k.inv.el._rect = rect(900, 90, 300, 700);
  const tip = k.inv._.tip;
  const slot = k.inv._.slotEls[0];
  slot._rect = rect(914, 194, 52, 52);
  // the words are taller than the room over the slot: placed over it, the tooltip's top is above the screen
  tip._rect = rect(840, -60, 220, 240);
  slot.focus();
  assert.equal(tip.hidden, false);
  assert.ok(tip.classList.contains('is-below'), 'under the slot');
  assert.equal(tip.style.top, `${246 - 90}px`);
  // with room over the slot it stays over it
  tip._rect = rect(840, 10, 220, 160);
  k.inv._.slotEls[1]._rect = rect(970, 194, 52, 52);
  k.inv._.slotEls[1].focus();
  assert.equal(tip.classList.contains('is-below'), false);
  assert.equal(tip.style.top, `${194 - 90}px`);
  assert.match(readFileSync(new URL('./econ.css', import.meta.url), 'utf8'), /\.econ-tip\.is-below \{ transform: translate\(-50%, 8px\); \}/);
});

test('before this holder\'s state comes, a course book says only its course (fail closed)', () => {
  const st = null;
  assert.deepEqual(bookLines(st, null, { kind: M181 }).map((l) => l.cls), ['course']);
  assert.equal(courseBookView(st, null, M181).ready, false);
});

test('the Read dialog of a course book has no course choice; Read sends once, for its own course', () => {
  const k = boot({ year: { coursesCompleted: ['math-1'] } });
  k.send({ ...DECLARED, items: [item(1, M181, 0, { qty: 3 })] });
  const it = k.client.state.items[0];
  const d = k.econ._.reader.open(it, () => k.client.state.items[0]);
  assert.equal(d.querySelector('[role="radiogroup"]'), null, 'no chooser');
  assert.equal(d.querySelectorAll('input').length, 0);
  assert.match(d.textContent, /This book counts for MATH 181 only\. 20 books pass it\./);
  assert.match(d.textContent, /MATH 181 · Books read 7 → 8 \/ 20/);
  const go = d.querySelector('.econ-read-go');
  assert.equal(go.textContent, 'Read for MATH 181');
  go.click(); go.click();
  const reads = k.net.of('econ_read');
  assert.equal(reads.length, 1, 'one send per confirm');
  assert.equal(reads[0].itemId, 1);
  assert.equal(reads[0].courseId, 'math-5');
});

test('a course book that cannot be read: the dialog says why and where it can go, with no Read button', () => {
  const k = boot({ year: { coursesCompleted: ['math-1'] } });
  k.send({ ...DECLARED, items: [item(1, M126, 0)] });
  const d = k.econ._.reader.open(k.client.state.items[0], () => k.client.state.items[0]);
  assert.equal(d.querySelector('.econ-read-go'), null);
  assert.equal(d.querySelector('.econ-read-none').textContent, `You have passed MATH 126 already. ${BOOK_SELL_HINT}`);
  assert.ok(d.querySelector('.econ-read-joe'), 'the way to the counter');
  assert.equal(k.net.of('econ_read').length, 0);
});

test('a state that comes while the dialog is open and takes the course away: Read sends nothing and says why', () => {
  const k = boot({ year: { coursesCompleted: ['math-1'] } });
  k.send({ ...DECLARED, items: [item(1, M181, 0)] });
  const d = k.econ._.reader.open(k.client.state.items[0], () => k.client.state.items[0]);
  k.year.set({ coursesCompleted: ['math-1', 'math-5'] });
  k.send({ ...DECLARED, items: [item(1, M181, 0)], courses: [{ courseId: 'math-5', books: 20, target: false }] });
  d.querySelector('.econ-read-go')?.click();
  assert.equal(k.net.of('econ_read').length, 0);
  assert.match(k.toasts.at(-1) || '', /You have passed MATH 181 already/);
});

test('department books keep the chooser', () => {
  const k = boot({ year: { department: null, coursesCompleted: ['math-1'] } });
  k.send({ items: [item(1, 'book.math', 0)], progress: {}, courses: [{ courseId: 'math-5', books: 0, target: true }, { courseId: 'math-2', books: 0, target: true }] });
  const d = k.econ._.reader.open(k.client.state.items[0], () => k.client.state.items[0]);
  assert.ok(d.querySelector('[role="radiogroup"]'));
  assert.equal(d.querySelectorAll('input[type="radio"], input').length, 2);
});

test('the server\'s not_readable refusal is said in words, with where the book can go', () => {
  assert.equal(errorText('not_readable', { reason: 'plan_full', courseId: 'math-5', kind: M181 }),
    `MATH 181 is not on your degree plan, and your plan is full (4 courses). ${BOOK_SELL_HINT}`);
  assert.equal(errorText('not_readable', { reason: 'prereq', courseId: 'math-5' }), `Pass MATH 126 first to read this. ${BOOK_SELL_HINT}`);
  assert.match(errorText('not_readable', { reason: 'passed', courseId: 'math-5', meta: { bound: true } }), /Bound to you: it cannot be sold\.$/);
  assert.equal(errorText('not_readable', {}), `You cannot read this Skill Book now. ${BOOK_SELL_HINT}`);
});

test('a lesson\'s course books are named as the Bag names them', () => {
  assert.equal(lessonBooksText({ kind: N300, courseId: 'nursing-2' }, { credits120: true }, 3), '+3 NURS 300 Skill Books. Read them to fill your NURS 300 bar.');
});

test('guide and help: get books for your courses, trade or sell the rest, 20 books pass a course', () => {
  assert.match(BOOK_LOOP_TEXT, /20 books read = course passed/);
  assert.match(BOOK_LOOP_TEXT, /trade them in the Market/);
  const st = { books: true, student: true, guide: { done: false }, items: [item(1, M181, 0)], progress: {}, courses: [], enrol: [], booksPerCourse: 20 };
  const s1 = guideStep({ state: st, bagOpen: false });
  assert.equal(s1.title, 'Get Skill Books for your courses');
  assert.match(s1.text, /Each Skill Book counts for its own course/);
  const s5 = guideStep({ state: { ...st, progress: { 'math-5': 1 } } });
  assert.match(s5.text, /Sell the books you cannot use at the counter, or trade them in the Market\./);
  // step 4 names a book that reads now; with none, where the others go
  const yv = { declared: true, deptId: 'math', completed: ['math-1'], credits120: true };
  const s4 = guideStep({ state: { ...st, items: [item(1, M126, 0), item(2, M181, 1)], enrol: [{ courseId: 'math-5' }], courses: [{ courseId: 'math-5', books: 0, target: true }] }, yv, bagOpen: true });
  assert.equal(s4.line, 'MATH 181 · Books read 0 → 1 / 20');
  const none = guideStep({ state: { ...st, items: [item(1, M126, 0)], enrol: [{ courseId: 'math-5' }] }, yv, bagOpen: true });
  assert.equal(none.line, null);
  assert.match(none.text, /sell them at the counter or trade them in the Market/);
  // the Bag's "?" says the new rule
  const k = boot();
  k.send({ items: [], progress: {}, courses: [] });
  assert.equal(k.inv._.help.title, BOOK_LOOP_TEXT);
});

// ---- the Market

test('a search resolves a course code or name to exact kinds, with the department wildcard; no text goes out', () => {
  const f = searchBooks('math 181', { credits120: true });
  assert.deepEqual(f.kinds, ['book.math', 'book.math-5']);
  assert.deepEqual(searchBooks('MATH181', { credits120: true }).kinds, f.kinds);
  assert.equal(searchLine(f), `Books for MATH 181 (${f.courses[0].title}), and Math wildcard books.`);
  const byName = searchBooks('nurs 300', { credits120: true });
  assert.deepEqual(byName.kinds, ['book.nursing', courseBookId('nursing-2')]);
  const none = searchBooks('zzzz', { credits120: true });
  assert.deepEqual(none.kinds, []);
  assert.match(searchLine(none), /No course matches/);
  assert.equal(searchBooks('   ', { credits120: true }), null);
  // too many matches: nothing is sent, the line asks for more
  const wide = searchBooks('1', { credits120: true });
  if (wide.tooMany) assert.deepEqual(wide.kinds, []);
  for (const k of f.kinds) assert.ok(k.length <= 64);
  assert.ok(f.kinds.length <= MARKET.maxKinds);
  // the query takes only valid exact ids: free text or unknown kinds are dropped
  assert.deepEqual(normQuery({ cat: 'book', kinds: ['book.math-5', 'book.math'], page: 0 }), { cat: 'book', kinds: ['book.math', 'book.math-5'], page: 0 });
  assert.deepEqual(normQuery({ cat: 'book', kinds: ['math 181'], page: 0 }), { cat: 'book', page: 0 });
  assert.notEqual(queryKey({ cat: 'book', kinds: ['book.math'] }), queryKey({ cat: 'book' }));
});

async function marketAt(pos) {
  const where = { pos };
  const k = boot({ market: true, player: () => where.pos });
  await k.econ.marketReady;
  k.send({ items: [item(1, M181, 0, { qty: 2 })], progress: {}, courses: [] });
  return { ...k, where, mi: k.econ._.market };
}

test('Market search sends the kinds filter and redraws in place; the next holder starts with an empty search', async () => {
  const k = await marketAt(AT_BOARD);
  k.econ.openMarket('buy');
  const m = k.mi.market;
  assert.equal(m._.search.hidden, false);
  m._.searchIn.value = 'MATH 181';
  m._.setSearch('MATH 181', { now: true });
  await new Promise((r) => setTimeout(r, 600)); // the read throttle (real timers on this path)
  const qs = k.net.of('econ_mkt_query');
  const last = qs.at(-1);
  assert.deepEqual(last.kinds, ['book.math', 'book.math-5']);
  assert.equal(last.cat, 'book');
  assert.equal(JSON.stringify(qs).includes('MATH 181'), false, 'no typed text reaches the server');
  assert.match(m._.searchNote.textContent, /Books for MATH 181/);
  k.net.recv({ t: 'econ_mkt_page', page: 0, total: 1, cat: 'book', kind: null, dept: null, kinds: last.kinds, median: {}, rows: [{ id: 5, kind: 'book.math', qty: 1, unit: 12, sellerName: 'Ada', expires: Date.now() + 3600e3 }] });
  const row = k.hud.querySelector('[data-listing="5"]');
  assert.ok(row, 'the answer is drawn');
  assert.match(row.textContent, /Wildcard/);
  // a search that finds nothing asks nothing
  const before = k.net.of('econ_mkt_query').length;
  m._.setSearch('qqqq', { now: true });
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(k.net.of('econ_mkt_query').length, before);
  // another holder: the search goes
  m._.setSearch('MATH 181', { now: true });
  k.year.set({ holderKind: 'account' }, 'signed_out');
  assert.equal(m._.filter.search, '');
  assert.equal(m._.filter.found, null);
  assert.equal(m._.searchIn.value, '');
});

test('list and buy only at the Market board: the prompt "Open the Market" there, the away line and the way elsewhere', async () => {
  const k = await marketAt({ x: MARKET_PLACE.x + MARKET_PLACE.r + 1, z: MARKET_PLACE.z });
  k.ui.update(1);
  const prompt = k.mi.prompt;
  assert.equal(prompt.hidden, true, 'no prompt off the board');
  k.econ.openMarket('buy');
  const m = k.mi.market;
  assert.equal(m._.banner.textContent, MARKET_AWAY_TEXT);
  assert.equal(m._.wayBtn.hidden, false);
  k.net.recv({ t: 'econ_mkt_page', page: 0, total: 1, median: {}, rows: [{ id: 9, kind: M181, qty: 1, unit: 20, sellerName: 'Ada', expires: Date.now() + 3600e3 }] });
  assert.equal(k.hud.querySelector('[data-listing="9"] .econ-mkt-buybtn').disabled, true);
  m._.wayBtn.click();
  assert.equal(k.pins.at(-1)?.name, MARKET_PLACE.name, 'the way to the board');
  assert.equal(m.isOpen, false);
  // walk to the board (inside its radius): the prompt, and buying opens up
  k.where.pos = { x: MARKET_PLACE.x + MARKET_PLACE.r - 1, z: MARKET_PLACE.z };
  k.ui.update(1);
  assert.equal(prompt.hidden, false);
  assert.equal(prompt.querySelector('.econ-mkt-prompt-btn').textContent, 'Open the Market');
  assert.match(prompt.textContent, /Market board/);
  prompt.querySelector('.econ-mkt-prompt-btn').click();
  assert.ok(m.isOpen);
  assert.equal(m._.banner.hidden, true);
  m.setTab('buy');
  k.net.recv({ t: 'econ_mkt_page', page: 0, total: 1, median: {}, rows: [{ id: 9, kind: M181, qty: 1, unit: 20, sellerName: 'Ada', expires: Date.now() + 3600e3 }] });
  assert.equal(k.hud.querySelector('[data-listing="9"] .econ-mkt-buybtn').disabled, false);
  // the Joe is not the market any more: no board row in the Bag at the Joe
  k.send({ atJoe: true, items: [item(1, M181, 0, { qty: 2 })], progress: {}, courses: [] });
  assert.equal(k.hud.querySelector('.econ-mkt-joe'), null);
});

test('a finger\'s tap on Buy opens the confirm dialog and nothing more: the tap\'s own click never reaches its button', async () => {
  const k = await marketAt({ x: MARKET_PLACE.x, z: MARKET_PLACE.z });
  k.econ.openMarket('buy');
  k.net.recv({ t: 'econ_mkt_page', page: 0, total: 1, median: {}, rows: [{ id: 9, kind: M181, qty: 1, unit: 20, sellerName: 'Ada', expires: Date.now() + 3600e3 }] });
  const buy = k.hud.querySelector('[data-listing="9"] .econ-mkt-buybtn');
  assert.equal(buy.disabled, false);
  const sent = k.net.sent.length;
  fire(buy, 'pointerdown', { pointerType: 'touch', pointerId: 7, clientX: 50, clientY: 50 });
  fire(buy, 'pointerup', { pointerType: 'touch', pointerId: 7, clientX: 50, clientY: 50 });
  const dlg = k.dom.doc.querySelector('.econ-mkt-dlg') || k.hud.querySelector('.econ-mkt-dlg');
  assert.ok(dlg, 'the confirm dialog');
  // the touch ends cancelled: no click from the browser for it (it would land on the dialog's confirm button)
  const end = fire(buy, 'touchend', { cancelable: true });
  assert.equal(end.defaultPrevented, true);
  assert.equal(k.net.sent.slice(sent).some((x) => x.t === 'econ_mkt_buy'), false, 'nothing bought by the tap');
  // a second touch that does nothing (moved off: a scroll) leaves its touchend alone
  fire(buy, 'pointerdown', { pointerType: 'touch', pointerId: 8, clientX: 50, clientY: 50 });
  fire(buy, 'pointermove', { pointerType: 'touch', pointerId: 8, clientX: 50, clientY: 90 });
  fire(buy, 'pointerup', { pointerType: 'touch', pointerId: 8, clientX: 50, clientY: 90 });
  assert.equal(fire(buy, 'touchend', { cancelable: true }).defaultPrevented, false);
});

test('a finger\'s tap on a book in Sell opens its listing form and nothing more: the tap\'s own click is never sent', async () => {
  const k = await marketAt(AT_BOARD);
  k.econ.openMarket('buy');
  const m = k.mi.market;
  m.setTab('sell');
  const tile = k.hud.querySelector('.econ-mkt-tile[data-item="1"]');
  assert.ok(tile && !tile.disabled, 'the book can be listed');
  fire(tile, 'pointerdown', { pointerType: 'touch', pointerId: 3, clientX: 40, clientY: 40 });
  fire(tile, 'pointerup', { pointerType: 'touch', pointerId: 3, clientX: 40, clientY: 40 });
  assert.ok(k.hud.querySelector('.econ-mkt-form[data-item="1"]'), 'the listing form');
  // the click that would follow would land on the form under the finger (its stepper or List button)
  assert.equal(fire(tile, 'touchend', { cancelable: true }).defaultPrevented, true);
  assert.equal(k.net.sent.some((x) => x.t === 'econ_mkt_list'), false, 'nothing listed by the tap');
});

test('a long press on a course book opens its Read dialog; lifting the finger reads nothing (its click is never sent)', async () => {
  const k = boot({ year: { coursesCompleted: ['math-1'] } });
  k.send({ ...DECLARED, items: [item(1, M181, 0, { qty: 3 })] });
  k.inv.open();
  const slot = k.inv._.slotEls[0];
  fire(slot, 'pointerdown', { pointerType: 'touch', pointerId: 5, clientX: 20, clientY: 20 });
  await new Promise((r) => setTimeout(r, 520)); // the hold (450 ms)
  const dlg = k.dom.doc.querySelector('[data-win="econ-read"]') || k.hud.querySelector('[data-win="econ-read"]');
  assert.ok(dlg, 'the Read dialog');
  fire(slot, 'pointerup', { pointerType: 'touch', pointerId: 5, clientX: 20, clientY: 20 });
  assert.equal(fire(slot, 'touchend', { cancelable: true }).defaultPrevented, true, 'no click lands on "Read for MATH 181"');
  assert.equal(k.net.sent.some((x) => x.t === 'econ_read' || x.t === 'econ_use'), false, 'nothing read');
  // a short tap selects and cancels its touchend (no click lands on the action bar that opens under the finger)
  fire(slot, 'pointerdown', { pointerType: 'touch', pointerId: 6, clientX: 20, clientY: 20 });
  fire(slot, 'pointerup', { pointerType: 'touch', pointerId: 6, clientX: 20, clientY: 20 });
  assert.equal(fire(slot, 'touchend', { cancelable: true }).defaultPrevented, true, 'no click lands on the action bar');
  assert.equal(slot.classList.contains('is-sel'), true, 'the book is selected');
  assert.equal(k.inv._.act.hidden, false, 'the action bar shows');
  assert.equal(k.net.sent.some((x) => x.t === 'econ_read' || x.t === 'econ_use'), false, 'nothing sent');
  // a touch that scrolls (moved off) leaves its touchend alone
  fire(slot, 'pointerdown', { pointerType: 'touch', pointerId: 7, clientX: 20, clientY: 20 });
  fire(slot, 'pointermove', { pointerType: 'touch', pointerId: 7, clientX: 20, clientY: 60 });
  fire(slot, 'pointerup', { pointerType: 'touch', pointerId: 7, clientX: 20, clientY: 60 });
  assert.equal(fire(slot, 'touchend', { cancelable: true }).defaultPrevented, false);
});

test('a finger\'s tap on a chest in the Bag selects it without pressing the Open button that appears under it', () => {
  const k = boot({ year: { coursesCompleted: ['math-1'] } });
  k.send({ ...DECLARED, items: [item(1, 'chest.book', 23, { qty: 2, bound: true })] });
  k.inv.open();
  const slot = k.inv._.slotEls[23];
  fire(slot, 'pointerdown', { pointerType: 'touch', pointerId: 8, clientX: 260, clientY: 480 });
  fire(slot, 'pointerup', { pointerType: 'touch', pointerId: 8, clientX: 260, clientY: 480 });
  assert.equal(slot.classList.contains('is-sel'), true, 'the chest is selected');
  assert.equal(k.inv._.act.hidden, false, 'the action bar shows');
  assert.equal(k.inv._.actUse.textContent, 'Open');
  // unless touchend is cancelled, the browser emits a click at the finger's spot, which now sits on the action bar's Open button
  const end = fire(slot, 'touchend', { cancelable: true });
  if (!end.defaultPrevented) k.inv._.actUse.click();
  assert.equal(k.net.of('econ_use').length, 0, 'the tap never opens the chest');
  assert.equal(end.defaultPrevented, true, 'touchend is cancelled');
  // pressing Open on a second tap opens the chest
  k.inv._.actUse.click();
  assert.equal(k.net.of('econ_use').length, 1, 'pressing Open opens the chest');
  // tapping an empty slot clears selection without cancelling touchend or sending anything
  const empty = k.inv._.slotEls[1];
  fire(empty, 'pointerdown', { pointerType: 'touch', pointerId: 9, clientX: 100, clientY: 200 });
  fire(empty, 'pointerup', { pointerType: 'touch', pointerId: 9, clientX: 100, clientY: 200 });
  assert.equal(fire(empty, 'touchend', { cancelable: true }).defaultPrevented, false);
  assert.equal(k.inv._.act.hidden, true);
  assert.equal(k.net.of('econ_use').length, 1);
});

test('market refusals away from the board name the board; My listings says listings stay up while offline', async () => {
  const k = await marketAt(AT_BOARD);
  assert.equal(errorText('not_at_place', { action: { t: 'econ_mkt_buy' }, place: 'quad-market' }), MARKET_AWAY_TEXT);
  assert.match(errorText('must_walk', { action: { t: 'econ_mkt_list' } }), /Market board on foot/);
  assert.match(errorText('must_walk', { action: { t: 'econ_task' } }), /^Walk there on foot/);
  k.econ.openMarket('mine');
  k.net.recv({ t: 'econ_mkt_mine', open: [], recent: [] });
  await new Promise((r) => setTimeout(r, 600));
  k.net.recv({ t: 'econ_mkt_mine', open: [], recent: [] });
  assert.equal(k.hud.querySelector('.econ-mkt-kept')?.textContent, KEPT_TEXT);
});

test('the map marker is the one shared place entry, in the ECON and market fold of src/main.js', () => {
  const main = readFileSync(new URL('../main.js', import.meta.url), 'utf8');
  const lines = main.split('\n').filter((l) => l.includes('marketPlace'));
  assert.equal(lines.length, 1, 'one line');
  assert.match(lines[0], /^\s*if \(import\.meta\.env\.VITE_ECON === '1' && import\.meta\.env\.VITE_ECON_MARKET === '1'\)/);
  assert.doesNotMatch(lines[0], /\d{2,}\.?\d*\s*,\s*z:/, 'no coordinates in main.js');
  // boot never waits for the ECON chunk for it: no await, and it comes after the place list is set
  assert.doesNotMatch(lines[0].split(' // ')[0], /\bawait\b/);
  assert.ok(main.indexOf(lines[0]) > main.indexOf('api.places = merged'), 'after api.places is set');
  assert.ok(main.indexOf(lines[0]) < main.indexOf('await econP.then((m) => m.installEcon'), 'before boot awaits the ECON chunk');
  const idx = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(idx, /x: MARKET_PLACE\.x, z: MARKET_PLACE\.z/);
  assert.match(idx, /VITE_ECON_MARKET === '1'/);
  // the prompt reads the same entry
  const inst = readFileSync(new URL('./market-install.js', import.meta.url), 'utf8');
  assert.match(inst, /atMarketPlace\(/);
  assert.doesNotMatch(inst, /\b140\b|\b524\b/);
});

test('installMarket alone: the prompt follows the player in and out of the board\'s radius', () => {
  let pos = AT_BOARD;
  const k = boot({ market: false });
  k.net.recv({ t: 'econ_cfg', on: true, market: 'on' });
  k.send({ items: [] });
  const mi = installMarket({ client: k.client, layers: createLayers({ api: {}, doc: k.dom.doc, win: k.dom.win }), doc: k.dom.doc, win: k.dom.win, autoFocus: () => false, isCompact: () => false, player: () => pos });
  assert.equal(mi.prompt.hidden, false);
  pos = { x: MARKET_PLACE.x, z: MARKET_PLACE.z + MARKET_PLACE.r + 0.5 };
  mi.refresh();
  assert.equal(mi.prompt.hidden, true);
  pos = null;
  mi.refresh();
  assert.equal(mi.prompt.hidden, true, 'no player: no prompt');
  mi.dispose();
});
