// FIRST_CLASS screens: off (cfg null) gives today's strings exactly; on gives the first-class ones. Also the client seam
// (year_cfg.firstClass -> client.firstClass), the Skill Book bars (GEOL 101 reads x/3) and the course list window.
import test from 'node:test';
import assert from 'node:assert/strict';
import { firstClassCfg } from '../../shared/first-class.js';
import {
  FIRST_CLASS_BUILDING, GO_CLASS_TOAST, GO_FIRST_CLASS, GO_NEXT_CLASS, booksNeed, booksRuleText, deptNoteText,
  firstClassBooksSentence, firstClassLabel, firstClassPassed, goClassButton, lessonPassText, nextCreditsLine,
  progressCardBadge, sessionNoteText, undeclaredNoteText,
} from './screens.js';
import { courseBookView, readTargets, readResultText, yearView } from '../econ/books.js';
import { coursesModel, planModel } from '../econ/model.js';
import { createAcademicClient } from '../year/academics/client.js';

const CFG = firstClassCfg(true);
const GEO = 'geology-1';

// ---------- pure builders ----------

test('booksNeed: the first-class course at its own number only while the switch is on', () => {
  assert.equal(booksNeed(GEO, null, 20), 20);
  assert.equal(booksNeed(GEO, CFG, 20), 3);
  assert.equal(booksNeed('cse-1', CFG, 20), 20);
  assert.equal(booksNeed('cse-1', CFG, undefined), 20);
  assert.equal(booksNeed('cse-1', null, 12), 12);
});

test('first-class course label: the code in the 120-credit catalogue, the title in the 36-course one', () => {
  assert.equal(firstClassLabel(CFG, { credits120: true }), 'GEOL 101');
  assert.equal(firstClassLabel(CFG, { credits120: false }), 'Earth Sciences Foundations');
  assert.equal(firstClassLabel(null), '');
  assert.equal(firstClassPassed(null, [GEO]), false);
  assert.equal(firstClassPassed(CFG, [GEO]), true);
  assert.equal(firstClassPassed(CFG, new Set([GEO])), true);
  assert.equal(firstClassPassed(CFG, []), false);
});

test('gold button: off none; on under level 5 and for a visitor; first then next class; from level 5 today', () => {
  assert.equal(goClassButton({ cfg: null, level: 1 }), null);
  assert.equal(goClassButton({ cfg: null, visitor: true }), null);
  assert.deepEqual(goClassButton({ cfg: CFG, level: 1 }), { label: 'Go to my first class' });
  assert.deepEqual(goClassButton({ cfg: CFG, level: 4, completed: [GEO] }), { label: 'Go to my next class' });
  assert.equal(goClassButton({ cfg: CFG, level: 5 }), null);
  assert.equal(goClassButton({ cfg: CFG, level: 9, completed: [GEO] }), null);
  assert.deepEqual(goClassButton({ cfg: CFG, visitor: true, level: 7 }), { label: 'Go to my first class' });
  assert.equal(GO_FIRST_CLASS, 'Go to my first class');
  assert.equal(GO_NEXT_CLASS, 'Go to my next class');
  assert.equal(GO_CLASS_TOAST, 'Follow the marker to Laxalt Mineral Engineering.');
  assert.equal(FIRST_CLASS_BUILDING, 'Laxalt Mineral Engineering');
});

test('course list books rule: off and after GEOL 101 today, on before it the first-class sentence', () => {
  const today = 'Read Skill Books for your courses: 20 books read = course passed (+3 credits).';
  assert.equal(booksRuleText({ cfg: null, per: 20 }), today);
  assert.equal(booksRuleText({ cfg: null, per: 20, completed: [GEO] }), today);
  assert.equal(booksRuleText({ cfg: CFG, per: 20, completed: [GEO] }), today);
  assert.equal(booksRuleText({ cfg: CFG, per: 20 }),
    'Read Skill Books for your courses. GEOL 101, your first class: 3 books read = passed (+3 credits). Every other course: 20 books.');
  assert.equal(firstClassBooksSentence(CFG, { credits120: false }),
    'Earth Sciences Foundations, your first class: 3 books read = passed (+3 credits). Every other course: 20 books.');
  assert.equal(firstClassBooksSentence(null), '');
});

test('"Next +3 cr" line: on with ECON state; empty when off or before the state; declared counts the plan only', () => {
  const econ = { books: true, progress: {}, enrol: [] };
  assert.equal(nextCreditsLine({ cfg: null, econ }), '');
  assert.equal(nextCreditsLine({ cfg: CFG, econ: null }), '', 'ECON state not here yet: no line');
  assert.equal(nextCreditsLine({ cfg: CFG, econ: { books: false, progress: {} } }), '', 'no bar list yet: no line');
  assert.equal(nextCreditsLine({ cfg: CFG, econ }), 'Next +3 cr: GEOL 101 0/3 books');
  assert.equal(nextCreditsLine({ cfg: CFG, econ: { books: true, progress: { [GEO]: 2 } } }), 'Next +3 cr: GEOL 101 2/3 books');
  assert.equal(nextCreditsLine({ cfg: CFG, econ: { books: true, progress: { [GEO]: 9 } } }), 'Next +3 cr: GEOL 101 3/3 books', 'never more than the need');
  // after GEOL 101 the nearest open course needs 20
  assert.match(nextCreditsLine({ cfg: CFG, completed: [GEO], econ }), /^Next \+3 cr: [A-Z]+ \d{3} 0\/20 books$/);
  assert.match(nextCreditsLine({ cfg: CFG, completed: [GEO], econ: { books: true, progress: { 'cse-1': 4 } } }), /^Next \+3 cr: CS \d{3} 4\/20 books$/);
  // declared: the plan's courses only
  assert.match(nextCreditsLine({ cfg: CFG, declared: true, econ: { books: true, progress: {}, enrol: [{ courseId: 'cse-1' }] } }), /^Next \+3 cr: CS \d{3} 0\/20 books$/);
  assert.equal(nextCreditsLine({ cfg: CFG, declared: true, econ: { books: true, progress: {}, enrol: [{ courseId: GEO }] } }), 'Next +3 cr: GEOL 101 0/3 books');
  assert.equal(nextCreditsLine({ cfg: CFG, declared: true, econ: { books: true, progress: {}, enrol: [] } }), '', 'nothing on the plan: no line');
  // the 36-course catalogue has no codes
  assert.equal(nextCreditsLine({ cfg: CFG, credits120: false, econ }), 'Next +3 cr: 0/3 books');
  for (const s of [nextCreditsLine({ cfg: CFG, econ: {} }), nextCreditsLine({ cfg: CFG, econ: { books: true } })]) {
    assert.ok(!/undefined|NaN/.test(s), s);
  }
});

test('120-credit card of an undeclared player: off today\'s chip; on the Next line with the total kept', () => {
  assert.deepEqual(progressCardBadge({ credits: 0, next: '' }), { badge: '0 / 120 cr', total: null });
  assert.deepEqual(progressCardBadge({ credits: 1, next: 'Next +3 cr: GEOL 101 0/3 books' }), { badge: 'Next +3 cr: GEOL 101 0/3 books', total: '1 / 120 credits' });
  assert.deepEqual(progressCardBadge({ credits: undefined }), { badge: '0 / 120 cr', total: null });
});

test('Character page notes: off and after GEOL 101 exactly today\'s; on the first-class wording', () => {
  const sess = 'Each class session grants +25 XP and Skill Books. Credits (+3 cr per course) come at 20 books read for the course.';
  assert.equal(sessionNoteText({ cfg: null, per: 20 }), sess);
  assert.equal(sessionNoteText({ cfg: CFG, per: 20, completed: [GEO] }), sess);
  assert.equal(sessionNoteText({ cfg: CFG, per: 20 }),
    'Each class session grants +25 XP and Skill Books. GEOL 101, your first class: 3 books read = passed (+3 credits). Every other course: 20 books.');

  assert.equal(deptNoteText({ cfg: null, per: 20, creditsToNext: 27, nextStanding: 'Sophomore' }),
    'Complete department courses (20 Skill Books read = +3 cr each) for 27 more credits to reach Sophomore.');
  assert.equal(deptNoteText({ cfg: null, per: 20, creditsToNext: 1, nextStanding: 'Junior' }),
    'Complete department courses (20 Skill Books read = +3 cr each) for 1 more credit to reach Junior.');
  assert.equal(deptNoteText({ cfg: CFG, per: 20, creditsToNext: 27, nextStanding: 'Sophomore' }),
    'GEOL 101, your first class: 3 books read = passed (+3 credits). Every other course: 20 books. Earn 27 more credits to reach Sophomore.');

  const und = 'Complete department courses (20 Skill Books read = +3 cr once each). Reach Level 5 to declare a department.';
  assert.equal(undeclaredNoteText({ cfg: null, per: 20, declareMinLevel: 5 }), und);
  assert.equal(undeclaredNoteText({ cfg: CFG, per: 20, completed: [GEO], declareMinLevel: 5 }), und);
  assert.equal(undeclaredNoteText({ cfg: CFG, per: 20, declareMinLevel: 5 }),
    'GEOL 101, your first class: 3 books read = passed (+3 credits). Every other course: 20 books. Reach Level 5 to declare a department.');
});

test('lesson summary: GEOL 101 reads 3 while on and not passed; every other case today\'s 20', () => {
  const today = 'Read Skill Books to finish this course: 20 books read = course passed (+3 credits).';
  assert.equal(lessonPassText({ cfg: null, courseId: GEO, per: 20 }), today);
  assert.equal(lessonPassText({ cfg: CFG, courseId: 'cse-1', per: 20 }), today);
  assert.equal(lessonPassText({ cfg: CFG, courseId: GEO, per: 20, completed: [GEO] }), today);
  assert.equal(lessonPassText({ cfg: CFG, courseId: GEO, per: 20 }), 'Read Skill Books to finish this course: 3 books read = course passed (+3 credits).');
});

test('new player-facing copy: no em dashes and short enough for a 390 px modal line', () => {
  const all = [
    booksRuleText({ cfg: CFG, per: 20 }), sessionNoteText({ cfg: CFG, per: 20 }), GO_CLASS_TOAST, GO_FIRST_CLASS, GO_NEXT_CLASS,
    nextCreditsLine({ cfg: CFG, econ: { books: true, progress: {} } }), lessonPassText({ cfg: CFG, courseId: GEO, per: 20 }),
  ];
  for (const s of all) assert.ok(!/[—–]/.test(s), s);
  assert.ok(nextCreditsLine({ cfg: CFG, econ: { books: true, progress: {} } }).length <= 32, 'the chip stays a chip');
});

// ---------- ECON bars ----------

const yearState = (extra = {}) => ({ online: true, serverAuthoritative: true, department: null, coursesCompleted: [], credits120: true, ...extra });
const econState = (extra = {}) => ({
  books: true, booksPerCourse: 20, enrol: [], progress: { [GEO]: 1, 'cse-1': 4 },
  courses: [{ courseId: GEO, books: 1, target: true }, { courseId: 'cse-1', books: 4, target: true }],
  items: [], ...extra,
});

test('yearView carries firstClass only while the switch is on', () => {
  const off = yearView({ getState: () => yearState() });
  assert.equal('firstClass' in off, false);
  const on = yearView({ getState: () => yearState(), firstClass: CFG });
  assert.deepEqual(on.firstClass, CFG);
  const fromState = yearView({ getState: () => yearState({ firstClass: CFG }) });
  assert.deepEqual(fromState.firstClass, CFG);
});

test('GEOL 101 course book and department book bars read x/3 while on, x/20 while off; other courses keep 20', () => {
  const st = econState();
  const yvOff = yearView({ getState: () => yearState() });
  const yvOn = yearView({ getState: () => yearState(), firstClass: CFG });
  assert.equal(courseBookView(st, yvOff, 'book.geology-1').per, 20);
  const v = courseBookView(st, yvOn, 'book.geology-1');
  assert.equal(v.per, 3);
  assert.equal(v.books, 1);
  assert.equal(v.readable, true);
  assert.equal(courseBookView(st, yvOn, 'book.cse-1').per, 20);

  const rOff = readTargets(st, yvOff, 'geology');
  assert.equal(rOff.targets.find((t) => t.courseId === GEO).per, 20);
  const rOn = readTargets(st, yvOn, 'geology');
  assert.equal(rOn.targets.find((t) => t.courseId === GEO).per, 3);
  assert.equal(readTargets(st, yvOn, 'cse').targets.find((t) => t.courseId === 'cse-1').per, 20);
});

test('read toast: the server\'s number first; the cfg only when the answer has none', () => {
  assert.equal(readResultText({ courseId: GEO, books: 2, booksPerCourse: 3 }, { credits120: true }), 'GEOL 101 · Books read 2 / 3.');
  assert.equal(readResultText({ courseId: GEO, books: 2 }, { credits120: true }), 'GEOL 101 · Books read 2 / 20.');
  assert.equal(readResultText({ courseId: GEO, books: 2 }, { credits120: true, firstClass: CFG }), 'GEOL 101 · Books read 2 / 3.');
});

test('Character page bars (coursesModel, planModel): GEOL 101 x/3 while on, x/20 off', () => {
  const st = econState();
  const off = coursesModel(yearState(), st);
  assert.equal(off.rows.find((r) => r.courseId === GEO).per, 20);
  const on = coursesModel(yearState({ firstClass: CFG }), st);
  const g = on.rows.find((r) => r.courseId === GEO);
  assert.equal(g.per, 3);
  assert.equal(g.books, 1);
  assert.equal(on.rows.find((r) => r.courseId === 'cse-1').per, 20);

  const pst = econState({ enrol: [{ courseId: GEO }, { courseId: 'geology-5' }], progress: { [GEO]: 2 } });
  const rowOf = (m, id) => m.blocks.flatMap((b) => b.rows).find((r) => r.courseId === id);
  const pOff = planModel(yearState({ department: 'geology' }), pst);
  assert.equal(rowOf(pOff, GEO).per, 20);
  const pOn = planModel(yearState({ department: 'geology', firstClass: CFG }), pst);
  assert.equal(rowOf(pOn, GEO).per, 3);
  assert.equal(rowOf(pOn, GEO).books, 2);
});

// ---------- client seam ----------

function fakeNet(url = 'ws://127.0.0.1:9151/ws') {
  const listeners = new Map();
  return {
    url, state: 'online', players: new Map(), sent: [],
    on(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, new Set()); listeners.get(ev).add(fn); return () => listeners.get(ev)?.delete(fn); },
    emit(ev, d) { for (const fn of [...(listeners.get(ev) || [])]) fn(d); },
    sendExt(o) { this.sent.push(o); return true; },
  };
}
function fakeStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}

test('client.firstClass follows year_cfg.firstClass: on, off again, junk is off, a disconnect keeps it like other cfg flags', () => {
  const net = fakeNet();
  const c = createAcademicClient({ net, storage: fakeStorage(), onStorageEvent: () => () => {}, credits120BuildOn: true });
  assert.equal(c.firstClass, null);
  assert.equal(c.config.firstClass, null);
  net.emit('message', { t: 'year_cfg', on: true, credits120: true, firstClass: { courseId: GEO, deptId: 'geology', books: 3 } });
  assert.deepEqual(c.firstClass, CFG);
  assert.deepEqual(c.config.firstClass, CFG);
  c.firstClass.books = 99; // a copy
  assert.equal(c.firstClass.books, 3);
  net.emit('state', 'offline');
  assert.deepEqual(c.firstClass, CFG, 'like credits120Active, it stays until the next year_cfg');
  assert.equal(c.credits120Active, true);
  net.emit('message', { t: 'year_cfg', on: true, credits120: true });
  assert.equal(c.firstClass, null, 'a later year_cfg without the field turns it off');
  net.emit('message', { t: 'year_cfg', on: true, firstClass: { courseId: 'cse-1', deptId: 'cse', books: 3 } });
  assert.equal(c.firstClass, null, 'only the course this build knows');
  c.dispose();
});

// ---------- course list window (DOM) ----------

function fakeDom() {
  class Cls {
    constructor() { this.s = new Set(); }
    add(...xs) { for (const x of xs) if (x) this.s.add(x); }
    remove(...xs) { for (const x of xs) this.s.delete(x); }
    contains(x) { return this.s.has(x); }
    toggle(x, on) { const v = on === undefined ? !this.s.has(x) : !!on; if (v) this.s.add(x); else this.s.delete(x); return v; }
  }
  class E {
    constructor(tag) {
      this.tag = String(tag).toUpperCase(); this.children = []; this.parent = null; this.attrs = {}; this.dataset = {};
      this.hidden = false; this.disabled = false; this._text = ''; this.ls = {}; this.style = { setProperty() {} }; this.classList = new Cls();
    }
    set className(v) { this.classList.s = new Set(String(v || '').split(/\s+/).filter(Boolean)); }
    get className() { return [...this.classList.s].join(' '); }
    get isConnected() { for (let x = this; x; x = x.parent) if (x === body) return true; return false; }
    set textContent(v) { this._text = String(v ?? ''); this.children = []; }
    get textContent() { return this.children.length ? this.children.map((c) => c.textContent).join(' ') : this._text; }
    append(...xs) {
      for (const x of xs) {
        if (x == null) continue;
        if (typeof x === 'string') { const t = new E('#text'); t._text = x; t.parent = this; this.children.push(t); continue; }
        x.parent = this; this.children.push(x);
      }
    }
    prepend(...xs) { const old = this.children; this.children = []; this.append(...xs); this.children.push(...old); }
    replaceChildren(...xs) { this.children = []; this._text = ''; this.append(...xs); }
    remove() { if (!this.parent) return; const i = this.parent.children.indexOf(this); if (i >= 0) this.parent.children.splice(i, 1); this.parent = null; }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return Object.hasOwn(this.attrs, k) ? this.attrs[k] : null; }
    removeAttribute(k) { delete this.attrs[k]; }
    addEventListener(t, f) { (this.ls[t] ||= []).push(f); }
    removeEventListener(t, f) { const a = this.ls[t]; if (a) { const i = a.indexOf(f); if (i >= 0) a.splice(i, 1); } }
    contains(n) { for (let x = n; x; x = x.parent) if (x === this) return true; return false; }
    matches(sel) {
      return sel.split(',').some((raw) => {
        const s = raw.trim();
        if (s === 'button') return this.tag === 'BUTTON';
        const m = s.match(/^\.([A-Za-z0-9_-]+)$/);
        return !!m && this.classList.contains(m[1]);
      });
    }
    closest(sel) { for (let x = this; x; x = x.parent) if (x.matches(sel)) return x; return null; }
    querySelectorAll(sel) { const out = []; const walk = (n) => { for (const c of n.children) { if (c.matches(sel)) out.push(c); walk(c); } }; walk(this); return out; }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    focus() {}
    blur() {}
    click() { if (this.disabled) return; const e = { target: this, preventDefault() {}, stopPropagation() {} }; for (let x = this; x; x = x.parent) for (const f of [...(x.ls.click || [])]) f(e); }
  }
  const body = new E('body');
  const uiRoot = new E('div'); uiRoot.attrs.id = 'ui';
  const hud = new E('div'); hud.className = 'ui-hud';
  uiRoot.append(hud); body.append(uiRoot);
  globalThis.document = {
    body, activeElement: null,
    createElement: (t) => new E(t), createElementNS: (_ns, t) => new E(t),
    getElementById: (id) => (id === 'ui' ? uiRoot : null),
    querySelector: (s) => body.querySelector(s),
    addEventListener() {}, removeEventListener() {},
  };
  globalThis.window = { innerWidth: 390, addEventListener() {}, removeEventListener() {} };
  return { uiRoot };
}

async function mountList({ firstClass = null, level = 1, completed = [], advisor = true, department = null } = {}) {
  const { uiRoot } = fakeDom();
  const { mountDepartmentUI } = await import('../year/academics/declare-ui.js');
  const net = fakeNet();
  const client = createAcademicClient({ net, storage: fakeStorage(), onStorageEvent: () => () => {}, credits120BuildOn: true, advisorBuildOn: true });
  const world = {
    buildings: [{ id: 'w354410164', fp: [[100, 100], [130, 100], [130, 130], [100, 130]] }],
    places: [{ name: 'Paul Laxalt Mineral Engineering', x: 115, z: 115, ref: 'w354410164' }],
  };
  const pins = [];
  const toasts = [];
  const engine = { playing: true, world, net, player: { x: 0, z: 0, mode: 'walk' } };
  const api = { net, places: world.places, onboard: { active: false }, guide: { setPin: (p) => pins.push(p) } };
  const ui = { showToast: (m) => toasts.push(m), syncModal() {} };
  const deptUI = mountDepartmentUI({ engine, api, ui, client });
  deptUI.setAdvisorBridge({ guideToAdvisor: () => 'pin' });
  net.emit('message', { t: 'year_cfg', on: true, credits120: true, advisor, ...(firstClass ? { firstClass } : {}) });
  const xp = [0, 0, 60, 150, 270, 420, 600][level] ?? 0;
  net.emit('message', { t: 'year_state', token: 'guestToken0123456789abcf', totalXp: xp, credits: completed.length * 3, credits120: true, coursesCompleted: completed, courseSessions: {}, ...(department ? { department } : {}) });
  const done = () => { deptUI.dispose?.(); client.dispose(); };
  return { uiRoot, client, deptUI, pins, toasts, done };
}

const dirText = (uiRoot) => uiRoot.querySelector('.yr-dir')?.textContent || '';
const goldButtons = (uiRoot) => uiRoot.querySelectorAll('.yr-dir-go').filter((b) => b.classList.contains('yr-btn-pri'));

test('course list, switch off: same gold Advisor button and chip as today; guideToFirstClass does nothing', async () => {
  const m = await mountList({ level: 1 });
  assert.equal(m.client.getState().level, 1);
  assert.equal(m.deptUI.openDepartments(), true);
  const gold = goldButtons(m.uiRoot);
  assert.equal(gold.length, 1);
  assert.equal(gold[0].textContent, 'Guide to Academic Advisor (declare major)');
  assert.match(dirText(m.uiRoot), /120-Credit Degree Progress 0 \/ 120 cr/);
  assert.ok(!/first class|Next \+3/.test(dirText(m.uiRoot)));
  assert.equal(m.deptUI.guideToFirstClass(), false);
  assert.equal(m.pins.length, 0);
  m.done();
});

test('course list, switch on under level 5: "Go to my first class" pins the Laxalt door and closes the list', async () => {
  const m = await mountList({ firstClass: CFG, level: 1 });
  assert.equal(m.deptUI.openDepartments(), true);
  const gold = goldButtons(m.uiRoot);
  assert.equal(gold.length, 1);
  assert.equal(gold[0].textContent, 'Go to my first class');
  gold[0].click();
  assert.equal(m.uiRoot.querySelector('.yr-dir'), null, 'the list closed');
  assert.equal(m.pins.length, 1);
  assert.equal(m.pins[0].id, 'dept:geology');
  assert.equal(m.pins[0].name, 'Paul Laxalt Mineral Engineering');
  assert.deepEqual(m.toasts, ['Follow the marker to Laxalt Mineral Engineering.']);
  assert.equal(m.deptUI.guideToFirstClass(), true);
  m.done();
});

test('course list, switch on: "Go to my next class" after GEOL 101; from level 5 the Advisor button as today', async () => {
  const m = await mountList({ firstClass: CFG, level: 2, completed: [GEO] });
  m.deptUI.openDepartments();
  assert.equal(goldButtons(m.uiRoot)[0].textContent, 'Go to my next class');
  m.done();
  const m5 = await mountList({ firstClass: CFG, level: 5 });
  assert.equal(m5.client.getState().level, 5);
  m5.deptUI.openDepartments();
  const gold = goldButtons(m5.uiRoot);
  // at level 5 undeclared the mandatory Declare window may stand in for the list; either way no first-class button
  assert.ok(!gold.some((b) => /my (first|next) class/.test(b.textContent)));
  m5.done();
  const m6 = await mountList({ firstClass: CFG, level: 6, department: 'cse' });
  assert.equal(m6.deptUI.openDepartments(), true);
  const g6 = goldButtons(m6.uiRoot);
  assert.equal(g6.length, 1);
  assert.equal(g6[0].textContent, 'Guide to Academic Advisor (switch major)');
  m6.done();
});
