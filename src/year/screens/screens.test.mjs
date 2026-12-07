import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  MONTHS,
  FALLBACK_HALLS,
  FALLBACK_COLLEGES,
  FALLBACK_TEXT,
  fmt,
  isUnsureCollege,
  defaultCollegeId,
  pickRandomHallId,
  labelFor,
  sayIdForTick,
  doorState,
  checklistItems,
  yearPageRows,
  fallbackPlaceName,
  formatDistanceMetres,
  formatMinutesToSunset,
} from './text.js';
import { createScreens } from './screens.js';
import { createYear } from '../engine.js';

const TEXT_DOC = path.resolve(import.meta.dirname, '../../../docs/designs/first-year-TEXT.md');
const SCREENS_CSS_PATH = path.resolve(import.meta.dirname, './screens.css');
const CALM_CSS_PATH = path.resolve(import.meta.dirname, '../../ui/calm/calm.css');

// ---- Minimal DOM harness for deterministic Node tests of createScreens() ----
function createFakeDOM() {
  const observers = new Set();
  function notifyAttr(el, attr) {
    for (const obs of observers) obs._notify(el, attr);
  }

  class FakeMutationObserver {
    constructor(cb) { this.cb = cb; this.entries = []; this.pending = false; }
    observe(target, opts = {}) {
      this.entries.push({ target, filter: opts.attributeFilter || null, attrs: !!opts.attributes });
      observers.add(this);
    }
    disconnect() { this.entries = []; observers.delete(this); }
    _notify(el, attr) {
      if (!this.entries.some((e) => e.attrs && e.target === el && (!e.filter || e.filter.includes(attr)))) return;
      if (this.pending) return;
      this.pending = true;
      queueMicrotask(() => {
        this.pending = false;
        if (this.entries.length) this.cb([], this);
      });
    }
  }

  class FakeClassList {
    constructor(el) { this.el = el; this.set = new Set(); }
    _sync() { this.el._className = [...this.set].join(' '); notifyAttr(this.el, 'class'); }
    setFrom(str) { this.set = new Set(String(str || '').split(/\s+/).filter(Boolean)); this._sync(); }
    add(...cs) { for (const c of cs) if (c) this.set.add(c); this._sync(); }
    remove(...cs) { for (const c of cs) this.set.delete(c); this._sync(); }
    toggle(c, force) { const on = force === undefined ? !this.set.has(c) : !!force; if (on) this.set.add(c); else this.set.delete(c); this._sync(); return on; }
    contains(c) { return this.set.has(c); }
  }

  class FakeNode {
    constructor(nodeType, text = '') {
      this.nodeType = nodeType;
      this.parentElement = null;
      this._text = text;
    }
    remove() {
      if (!this.parentElement) return;
      const i = this.parentElement._nodes.indexOf(this);
      if (i >= 0) this.parentElement._nodes.splice(i, 1);
      this.parentElement = null;
    }
  }

  function matchSingle(el, sel) {
    sel = sel.trim();
    if (!sel || el.nodeType !== 1) return false;
    if (sel.includes(':not([hidden])')) {
      if (el.hidden) return false;
      sel = sel.replace(':not([hidden])', '');
    }
    const attrMatches = [...sel.matchAll(/\[([^\]=]+)(?:="([^"]*)")?\]/g)];
    const base = sel.replace(/\[[^\]]*\]/g, '');
    const parts = base.split(/(?=\.)/).filter(Boolean);
    for (const p of parts) {
      if (p.startsWith('.')) {
        if (!el.classList.contains(p.slice(1))) return false;
      } else if (el.tagName !== p.toUpperCase()) {
        return false;
      }
    }
    for (const [, name, val] of attrMatches) {
      if (name === 'hidden') { if (!el.hidden) return false; continue; }
      const got = el.getAttribute(name);
      if (val === undefined) { if (got === null) return false; }
      else if (got !== val) return false;
    }
    return true;
  }

  function matchesSelector(el, sel) {
    return sel.split(',').some((part) => matchSingle(el, part));
  }

  class FakeEl extends FakeNode {
    constructor(tag) {
      super(1);
      this.tagName = tag.toUpperCase();
      this._className = '';
      this.classList = new FakeClassList(this);
      this._nodes = [];
      this._attrs = new Map();
      this._listeners = new Map();
      this._text = '';
      this._html = '';
      this._hidden = false;
      this.dataset = {};
      this.style = {
        _props: new Map(),
        setProperty(k, v) { this._props.set(k, v); },
        getPropertyValue(k) { return this._props.get(k) || ''; },
        removeProperty(k) { this._props.delete(k); },
      };
      this.scrollTop = 0;
    }
    get hidden() { return this._hidden; }
    set hidden(v) { const next = !!v; if (next !== this._hidden) { this._hidden = next; notifyAttr(this, 'hidden'); } }
    get className() { return this._className; }
    set className(v) { this.classList.setFrom(v); }
    get children() { return this._nodes.filter((n) => n.nodeType === 1); }
    get firstChild() { return this._nodes[0] || null; }
    get textContent() {
      if (!this._nodes.length) return this._text;
      return this._nodes.map((n) => (n.nodeType === 1 ? n.textContent : '')).join('');
    }
    set textContent(v) {
      for (const n of this._nodes) n.parentElement = null;
      this._nodes = [];
      this._text = v == null ? '' : String(v);
      this._html = '';
    }
    get innerHTML() { return this._html; }
    set innerHTML(v) {
      for (const n of this._nodes) n.parentElement = null;
      this._nodes = [];
      this._text = '';
      this._html = String(v || '');
    }
    appendChild(n) {
      if (n.parentElement) n.remove();
      n.parentElement = this;
      this._nodes.push(n);
      return n;
    }
    append(...ns) { for (const n of ns) this.appendChild(n); }
    insertBefore(n, ref) {
      if (n.parentElement) n.remove();
      n.parentElement = this;
      const idx = ref ? this._nodes.indexOf(ref) : -1;
      if (idx >= 0) this._nodes.splice(idx, 0, n);
      else this._nodes.push(n);
      return n;
    }
    setAttribute(k, v) { this._attrs.set(k, String(v)); }
    getAttribute(k) { return this._attrs.has(k) ? this._attrs.get(k) : null; }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, new Set());
      this._listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) { this._listeners.get(type)?.delete(fn); }
    dispatch(type, ev = {}) {
      const event = { target: this, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}, ...ev };
      for (const fn of [...(this._listeners.get(type) || [])]) fn(event);
    }
    click() { this.dispatch('click'); }
    focus() { if (!this._hidden) doc.activeElement = this; }
    blur() { if (doc.activeElement === this) doc.activeElement = doc.body; }
    matches(sel) { return matchesSelector(this, sel); }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur.nodeType === 1 && matchesSelector(cur, sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    contains(node) {
      let cur = node;
      while (cur) { if (cur === this) return true; cur = cur.parentElement; }
      return false;
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const c of n.children) {
          if (matchesSelector(c, sel)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  }

  const winListeners = new Map();
  const win = {
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { winListeners.get(type)?.delete(fn); },
    dispatch(type, ev = {}) {
      let stopped = false;
      const event = {
        preventDefault() {},
        stopPropagation() {},
        stopImmediatePropagation() { stopped = true; },
        ...ev,
      };
      for (const fn of [...(winListeners.get(type) || [])]) {
        fn(event);
        if (stopped) break;
      }
    },
  };

  const doc = {
    body: new FakeEl('body'),
    activeElement: null,
    createElement(tag) { return new FakeEl(tag); },
    createComment(txt) { return new FakeNode(8, txt); },
  };
  doc.activeElement = doc.body;
  return { doc, win, FakeEl, FakeMutationObserver };
}

function makeFakeYear(initial = null, persistent = true) {
  const et = new EventTarget();
  let st = initial ? { ...initial } : null;
  Object.defineProperty(et, 'state', { get: () => (st ? { ...st } : null) });
  Object.defineProperty(et, 'persistent', { get: () => persistent });
  et.start = (hall, college) => {
    st = { hall, college, ticks: 0, doneDate: null };
    et.dispatchEvent(new CustomEvent('chapter', { detail: { ...st } }));
  };
  et.resume = () => {
    if (!st) return;
    et.dispatchEvent(new CustomEvent('chapter', { detail: { ...st } }));
  };
  et.reset = () => { st = null; };
  et.earnTick = (n, doneDate = '2026-12-03') => {
    if (!st) return;
    st = { ...st, ticks: n, doneDate: n >= 4 ? doneDate : null };
    et.dispatchEvent(new CustomEvent('tick', { detail: { ...st } }));
    if (n >= 4) et.dispatchEvent(new CustomEvent('done', { detail: { ...st } }));
  };
  et.syncTo = (next) => {
    st = next ? { ...next } : null;
    et.dispatchEvent(new CustomEvent('sync', { detail: st ? { ...st } : null }));
  };
  return et;
}

function buildTitleScaffold(doc) {
  const uiRoot = doc.createElement('div'); uiRoot.className = 'unr-ui compact';
  const hud = doc.createElement('div'); hud.className = 'ui-hud'; hud.hidden = true;
  const title = doc.createElement('div'); title.className = 'ui-title';
  const card = doc.createElement('div'); card.className = 'title-card';
  const body = doc.createElement('div'); body.className = 'title-body';
  const head = doc.createElement('div'); head.className = 'cust-head';
  const styleRow = doc.createElement('div'); styleRow.className = 'style-toggle';
  const tabs = doc.createElement('div'); tabs.className = 'cust-tabs';
  const row = doc.createElement('div'); row.className = 'cust-row';
  const sw = doc.createElement('button'); sw.className = 'swatch'; sw.setAttribute('aria-pressed', 'true'); sw.style.setProperty('--c', '#003366');
  row.append(sw);
  const ctl = doc.createElement('div'); ctl.className = 'ctl-hint';
  body.append(head, styleRow, tabs, row, ctl);

  const foot = doc.createElement('div'); foot.className = 'title-foot';
  const play = doc.createElement('button'); play.className = 'btn btn-primary btn-play';
  const disc = doc.createElement('p'); disc.className = 'disclaimer'; disc.textContent = FALLBACK_TEXT.disclaimer;
  foot.append(play, disc);
  card.append(body, foot);
  title.append(card);
  uiRoot.append(hud, title);
  doc.body.append(uiRoot);
  return { uiRoot, hud, title, card, body, foot, play, sw, ctl };
}

test('FALLBACK_TEXT matches every approved player string in first-year-TEXT.md verbatim', () => {
  const md = fs.readFileSync(TEXT_DOC, 'utf8');
  const expected = new Map();
  for (const line of md.split(/\r?\n/)) {
    if (!line.startsWith('|')) continue;
    const cols = line.split('|').slice(1, -1).map((c) => c.trim());
    if (cols.length < 2) continue;
    const id = cols[0];
    if (!id || id === 'id' || /^-+$/.test(id)) continue;
    let raw = cols.length === 3 && (id.startsWith('ch1.say.') || id === 'ch1.done' || id.startsWith('off.'))
      ? cols[2]
      : cols[1];
    if (id === 'who.hall.chips' || id === 'who.college.chips' || id === 'off.edge') continue;
    raw = raw
      .replace(/\s*\*\([^)]*\)\*\s*$/g, '')
      .replace(/\s*\(S\d+[^)]*\)\s*$/g, '')
      .trim();
    expected.set(id, raw);
  }

  assert.ok(expected.size >= 38, `expected at least 38 text IDs, parsed ${expected.size}`);
  for (const [id, text] of expected) {
    assert.equal(FALLBACK_TEXT[id], text, `mismatch for approved text ID "${id}"`);
  }
  for (const [id, text] of Object.entries(FALLBACK_TEXT)) {
    assert.equal(text.includes('!'), false, `exclamation mark forbidden in "${id}"`);
    assert.equal(/\b(epic|legendary)\b/i.test(text), false, `forbidden hype word in "${id}"`);
  }
});

test('doorState covers new player, mid-August continue, and post-August done', () => {
  const fresh = doorState(null, null);
  assert.equal(fresh.mode, 'start');
  assert.equal(fresh.title, 'Start your year');
  assert.equal(fresh.sub, 'August to May, one month at a time.');

  const mid = doorState(null, { hall: 'nye', college: 'engineering', ticks: 2, doneDate: null });
  assert.equal(mid.mode, 'continue');
  assert.equal(mid.title, 'Continue: August');
  assert.equal(mid.sub, 'August to May, one month at a time.');

  const done = doorState(null, { hall: 'nye', college: 'engineering', ticks: 4, doneDate: '2026-12-03' });
  assert.equal(done.mode, 'done');
  assert.equal(done.title, 'August · done');
  assert.equal(done.sub, 'September opens soon. Until then, the campus is yours.');
});

test('college unsure detection works across arbitrary chapter college IDs', () => {
  const custom = [
    { id: 'eng', label: 'Engineering' },
    { id: 'idk_01', label: 'Not sure yet' },
  ];
  assert.equal(isUnsureCollege('idk_01', custom), true);
  assert.equal(isUnsureCollege('eng', custom), false);
  assert.equal(defaultCollegeId(custom), 'idk_01');
  assert.equal(isUnsureCollege('not-sure-yet', []), true);
  assert.equal(isUnsureCollege('unsure', FALLBACK_COLLEGES), true);
  assert.equal(defaultCollegeId(FALLBACK_COLLEGES), 'unsure');
});

test('pickRandomHallId chooses deterministically with custom rng', () => {
  assert.equal(pickRandomHallId(FALLBACK_HALLS, () => 0), 'argenta');
  assert.equal(pickRandomHallId(FALLBACK_HALLS, () => 0.99), 'sierra');
  assert.equal(labelFor(FALLBACK_HALLS, 'nevada-llc'), 'Nevada LLC');
});

test('checklistItems handles college building vs Not sure yet and tick progression', () => {
  const eng = checklistItems(null, { hall: 'argenta', college: 'engineering', ticks: 1, doneDate: null }, {
    building: 'William Pennington Engineering Building',
  });
  assert.equal(eng.length, 4);
  assert.equal(eng[0].state, 'done');
  assert.equal(eng[1].state, 'now');
  assert.equal(eng[1].text, 'Find William Pennington Engineering Building');
  assert.equal(eng[2].state, 'next');
  assert.equal(eng[3].state, 'next');

  const unsure = checklistItems(null, { hall: 'argenta', college: 'unsure', ticks: 1, doneDate: null });
  assert.equal(unsure[1].text, 'Find the Advising Center in the Pennington Student Achievement Center');
});

test('sayIdForTick selects exact approved ID per tick and college choice', () => {
  assert.equal(sayIdForTick(1, 'engineering'), 'ch1.say.statue');
  assert.equal(sayIdForTick(2, 'engineering'), 'ch1.say.building');
  assert.equal(sayIdForTick(2, 'unsure'), 'ch1.say.advising');
  assert.equal(sayIdForTick(3, 'unsure'), 'ch1.say.pack');
  assert.equal(sayIdForTick(4, 'unsure'), 'ch1.say.lake');
  assert.equal(sayIdForTick(0, 'unsure'), null);
});

test('yearPageRows returns ten months August through May with exact copy', () => {
  assert.equal(MONTHS.length, 10);
  const inProgress = yearPageRows(null, { hall: 'nye', college: 'science', ticks: 2, doneDate: null });
  assert.equal(inProgress.length, 10);
  assert.equal(inProgress[0].status, 'now');
  assert.equal(inProgress[0].text, 'August: Move-in, now');
  assert.equal(inProgress[1].status, 'soon');
  assert.equal(inProgress[1].text, 'September: opens soon');
  assert.equal(inProgress[9].text, 'May: opens soon');

  const finished = yearPageRows(null, { hall: 'nye', college: 'science', ticks: 4, doneDate: '2026-12-03' });
  assert.equal(finished[0].status, 'done');
  assert.equal(finished[0].text, 'August: Move-in, done on 2026-12-03');
  assert.equal(finished[1].text, 'September: opens soon');
});

test('fmt uses provided chapter text dictionary and substitutes placeholders', () => {
  const custom = { 'ch1.body': 'Boxes waiting in {hall}.' };
  assert.equal(fmt(custom, 'ch1.body', { hall: 'Peavine' }), 'Boxes waiting in Peavine.');
  assert.equal(fmt(custom, 'ch1.done'), "That's August.");
});

test('distance, sunset minutes, and fallback place helpers handle edge values', () => {
  assert.equal(formatDistanceMetres(179.6), 180);
  assert.equal(formatDistanceMetres(-3), 0);
  assert.equal(formatDistanceMetres(null), null);
  assert.equal(formatDistanceMetres(NaN), null);

  assert.equal(formatMinutesToSunset(0), 0);
  assert.equal(formatMinutesToSunset(-2), 0);
  assert.equal(formatMinutesToSunset(0.2), 1);
  assert.equal(formatMinutesToSunset(41.6), 42);
  assert.equal(formatMinutesToSunset(undefined), null);

  assert.equal(fallbackPlaceName(0, 'engineering'), 'John Mackay statue');
  assert.equal(fallbackPlaceName(1, 'unsure'), 'Advising Center');
  assert.equal(fallbackPlaceName(1, 'engineering', { building: 'William Pennington Engineering Building' }), 'William Pennington Engineering Building');
  assert.equal(fallbackPlaceName(2, 'engineering'), 'Pack Place');
  assert.equal(fallbackPlaceName(3, 'engineering'), 'Manzanita Lake');
});

test('arrows on Student and Adventurer preserve the selected hall and college', () => {
  const { doc, win } = createFakeDOM();
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.document = doc;
  globalThis.window = win;
  let screens;
  try {
    const { body, foot, uiRoot } = buildTitleScaffold(doc);
    const styleRow = body.querySelector('.style-toggle');
    for (const label of ['Student', 'Adventurer']) {
      const button = doc.createElement('button');
      button.setAttribute('role', 'radio');
      button.textContent = label;
      styleRow.append(button);
    }
    screens = createScreens(foot, { year: makeFakeYear() });
    foot.querySelector('.yr-door-year').click();
    assert.ok(uiRoot.querySelector('.yr-look-host').contains(styleRow));
    const pick = (group, id) => uiRoot.querySelector(group).children.find(b => b.dataset.value === id);
    const hall = pick('.yr-chips-hall', 'nye');
    const college = pick('.yr-chips-college', 'engineering');
    hall.click();
    college.click();

    for (const look of styleRow.children) {
      look.focus();
      for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) {
        win.dispatch('keydown', { key, target: doc.activeElement });
        assert.equal(hall.getAttribute('aria-checked'), 'true', `${look.textContent} ${key} changed hall`);
        assert.equal(college.getAttribute('aria-checked'), 'true', `${look.textContent} ${key} changed college`);
        assert.equal(doc.activeElement, look, `${look.textContent} ${key} moved focus`);
      }
    }
  } finally {
    screens?.dispose();
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

test('createScreens DOM lifecycle: two-tap start, picker reuse, ticks, sunset skip, done, year page and reset', async () => {
  const { doc, win } = createFakeDOM();
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.document = doc;
  globalThis.window = win;

  try {
    const { uiRoot, hud, title, body, foot, play, sw, ctl } = buildTitleScaffold(doc);
    const year = makeFakeYear(null, false); // private window: persistent=false
    let started = 0;
    let skipped = 0;
    const begun = [];
    let chAdapter = null;

    const handle = createScreens(foot, {
      year,
      halls: FALLBACK_HALLS.map(hall => ({ ...hall, name: hall.label + ' Hall' })),
      rng: () => 0.15, // Great Basin
      start: () => { started++; title.hidden = true; hud.hidden = false; },
      begin: (hall, college) => {
        begun.push({ hall, college });
        if (hall && college) year.start(hall, college);
        else year.resume();
        chAdapter = {
          target: (k) => [
            { x: 0, z: 0, label: 'John Mackay statue', building: 'John Mackay statue' },
            { x: 1, z: 1, label: 'William Pennington Engineering Building', building: 'William Pennington Engineering Building' },
            { x: 2, z: 2, label: 'Pack Place', building: 'Argenta Hall' },
            { x: 3, z: 3, label: 'Manzanita Lake', building: 'Manzanita Lake' },
          ][k] || null,
        };
        title.hidden = true;
        hud.hidden = false;
      },
      chapter: () => chAdapter,
      skipSunset: () => { skipped++; },
    });

    // Start screen: original Play hidden, two doors + private-storage note visible
    assert.equal(play.hidden, true);
    const doorYear = foot.querySelector('.yr-door-year');
    const doorWalk = foot.querySelector('.yr-door-walk');
    const storageNote = foot.querySelector('.yr-storage-note');
    assert.equal(storageNote.hidden, false);
    assert.equal(storageNote.textContent, FALLBACK_TEXT['off.storage']);
    assert.equal(doorYear.querySelector('.yr-door-title').textContent, 'Start your year');
    assert.equal(doorWalk.querySelector('.yr-door-title').textContent, 'Just walk around');

    // Tap 1: Start your year -> opens "Who are you?" and moves actual picker nodes into .yr-look-host
    doorYear.click();
    assert.equal(body.hidden, true);
    assert.equal(foot.hidden, true);
    const lookHost = uiRoot.querySelector('.yr-look-host');
    assert.equal(lookHost.contains(sw), true, 'actual picker swatch moved into Q3');
    assert.equal(body.contains(ctl), true, 'controls hint stays in title-body');

    const radios = uiRoot.querySelector('.yr-chips-hall').querySelectorAll('.yr-pick-chip');
    win.dispatch('keydown', { key: 'ArrowRight', target: radios[0] });
    assert.equal(doc.activeElement, radios[1]);
    assert.equal(radios[1].getAttribute('aria-checked'), 'true');
    assert.equal(radios[0].tabIndex, -1);

    // Back restores picker nodes cleanly
    uiRoot.querySelector('.yr-who-back').click();
    assert.equal(body.contains(sw), true, 'actual picker swatch restored to title-body on Back');
    assert.equal(body.hidden, false);
    assert.equal(foot.hidden, false);

    // Two-tap start: Start your year -> Move in (default random hall + Not sure yet)
    doorYear.click();
    uiRoot.querySelector('.yr-who-go').click();
    assert.equal(begun.length, 1);
    assert.equal(begun[0].hall, 'great-basin');
    assert.equal(begun[0].college, 'unsure');
    assert.equal(body.contains(sw), true, 'picker restored after Move in');

    // Flush microtask so chapter adapter target refreshes
    await Promise.resolve();
    const yrHud = uiRoot.querySelector('.yr-hud');
    assert.equal(yrHud.hidden, false);
    assert.equal(uiRoot.querySelector('.yr-title-card-wrap').hidden, false);
    assert.match(uiRoot.querySelector('.yr-tc-body').textContent, /Your boxes are in Great Basin Hall\./);

    // update() updates distance and moving=true dismisses title card
    handle.update({ distance: 180.4, atLake: false, minutesToSunset: 45, moving: false });
    assert.equal(uiRoot.querySelector('.yr-chip').textContent, 'Aug · John Mackay statue · 180 m');
    handle.update({ distance: 175, atLake: false, minutesToSunset: 45, moving: true });
    assert.equal(uiRoot.querySelector('.yr-title-card-wrap').hidden, true);

    // Ticks 1, 2 (unsure -> advising), 3 -> along-the-way lines appear once each
    year.earnTick(1);
    assert.equal(uiRoot.querySelector('.yr-say').textContent, FALLBACK_TEXT['ch1.say.statue']);
    year.earnTick(2);
    assert.equal(uiRoot.querySelector('.yr-say').textContent, FALLBACK_TEXT['ch1.say.advising']);
    year.earnTick(3);
    assert.equal(uiRoot.querySelector('.yr-say').textContent, FALLBACK_TEXT['ch1.say.pack']);

    // At lake before sunset -> sunset wait + skip button visible and wired
    handle.update({ distance: 10, atLake: true, minutesToSunset: 27, moving: false });
    assert.equal(uiRoot.querySelector('.yr-sunset-bar').hidden, false);
    assert.equal(uiRoot.querySelector('.yr-sunset-wait').textContent, 'Sunset is in 27 min.');
    uiRoot.querySelector('.yr-sunset-btn').click();
    assert.equal(skipped, 1);
    uiRoot.querySelector('.yr-chip').click();
    assert.ok(uiRoot.querySelector('.yr-list-skip'));
    handle.update({ distance: 35, atLake: false, minutesToSunset: 27, moving: true });
    assert.equal(uiRoot.querySelector('.yr-sunset-bar').hidden, true);
    assert.equal(uiRoot.querySelector('.yr-list-skip'), null);
    uiRoot.querySelector('.yr-chip').click();

    // Tick 4 + done -> lake say line AND That's August. completion card, chip becomes August · done
    year.earnTick(4, '2026-12-03');
    assert.equal(uiRoot.querySelector('.yr-say').textContent, FALLBACK_TEXT['ch1.say.lake']);
    assert.equal(uiRoot.querySelector('.yr-done-wrap').hidden, false);
    assert.equal(uiRoot.querySelector('.yr-done-title').textContent, "That's August.");
    assert.equal(uiRoot.querySelector('.yr-chip').textContent, 'August · done');

    // Open Year page -> 10 rows + private storage warning + 2-step reset
    uiRoot.querySelector('.yr-done-year').click();
    assert.equal(uiRoot.querySelector('.yr-year-modal').hidden, false);
    assert.equal(uiRoot.querySelectorAll('.yr-year-row').length, 10);
    const back = uiRoot.querySelector('.yr-year-card').querySelector('.yr-close-btn');
    assert.equal(doc.activeElement, back);
    win.dispatch('keydown', { key: 'Tab', shiftKey: true });
    assert.equal(doc.activeElement, uiRoot.querySelector('.yr-reset-btn'));
    win.dispatch('keydown', { key: 'Tab' });
    assert.equal(doc.activeElement, back);
    win.dispatch('keydown', { key: 'Escape' });
    assert.equal(doc.activeElement, uiRoot.querySelector('.yr-chip'));
    uiRoot.querySelector('.yr-chip').click();
    uiRoot.querySelector('.yr-open-year').click();
    assert.equal(uiRoot.querySelector('.yr-year-saved').textContent, FALLBACK_TEXT['off.storage']);
    uiRoot.querySelector('.yr-reset-btn').click();
    assert.equal(uiRoot.querySelector('.yr-reset-box').hidden, false);
    uiRoot.querySelector('.yr-reset-yes').click();
    assert.equal(year.state, null);
    assert.equal(uiRoot.querySelector('.yr-who-modal').hidden, false);

    assert.equal(doc.activeElement, uiRoot.querySelector('.yr-who-go'));
    win.dispatch('keydown', { key: 'Tab' });
    assert.equal(doc.activeElement, uiRoot.querySelector('.yr-who-back'));
    win.dispatch('keydown', { key: 'Tab', shiftKey: true });
    assert.equal(doc.activeElement, uiRoot.querySelector('.yr-who-go'));
    win.dispatch('keydown', { key: 'Enter', target: uiRoot.querySelector('.yr-chip') });
    assert.equal(year.state, null);

    // Escape closes in-game Who are you? modal cleanly
    win.dispatch('keydown', { key: 'Escape', target: doc.body });
    assert.equal(uiRoot.querySelector('.yr-who-modal').hidden, true);
    assert.equal(body.contains(sw), true);

    // Just walk around calls start() and keeps year HUD hidden
    title.hidden = false;
    doorWalk.click();
    assert.equal(started, 1);
    assert.equal(yrHud.hidden, true);

    handle.dispose();
    assert.equal(play.hidden, false);
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

test('createScreens handles detached createTitle() mount before .ui-title is attached to #ui', async () => {
  const { doc, win } = createFakeDOM();
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.document = doc;
  globalThis.window = win;

  try {
    const uiRoot = doc.createElement('div'); uiRoot.className = 'unr-ui';
    doc.body.append(uiRoot);
    const title = doc.createElement('div'); title.className = 'ui-title';
    const card = doc.createElement('div'); card.className = 'title-card';
    const body = doc.createElement('div'); body.className = 'title-body';
    const foot = doc.createElement('div'); foot.className = 'title-foot';
    card.append(body, foot);
    title.append(card);
    // Note: title is NOT yet attached to uiRoot (mirrors src/ui/index.js line 33!)
    const year = makeFakeYear(null, true);
    const handle = createScreens(foot, {
      year,
      begin: (hall, college) => year.start(hall, college),
      chapter: () => null,
    });
    // Now src/ui/index.js attaches .ui-title to #ui, and later creates .ui-hud
    uiRoot.append(title);
    await Promise.resolve();
    const hud = doc.createElement('div'); hud.className = 'ui-hud';
    uiRoot.insertBefore(hud, title);

    foot.querySelector('.yr-door-year').click();
    uiRoot.querySelector('.yr-who-go').click();
    await Promise.resolve();

    const yrHud = hud.querySelector('.yr-hud');
    assert.ok(yrHud, '.yr-hud must mount inside .ui-hud, never trapped inside .title-card');
    assert.equal(card.querySelector('.yr-hud'), null);
    assert.equal(yrHud.hidden, false);
    handle.dispose();
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

function buildCalmStart(doc, title) {
  title.classList.add('calm-title');
  const panel = doc.createElement('div'); panel.className = 'calm-start';
  const name = doc.createElement('h1'); name.className = 'calm-name'; name.textContent = 'UNR Simulator';
  const calmPlay = doc.createElement('button'); calmPlay.className = 'calm-btn calm-btn-main'; calmPlay.textContent = 'Play';
  const cust = doc.createElement('button'); cust.className = 'calm-btn'; cust.textContent = 'Customize';
  const line = doc.createElement('p'); line.className = 'calm-line'; line.textContent = 'Walk, run and bike around a stylised University of Nevada, Reno.';
  const links = doc.createElement('div'); links.className = 'calm-links';
  const helpLink = doc.createElement('button'); helpLink.className = 'calm-link'; helpLink.textContent = 'Controls and help';
  const aboutLink = doc.createElement('button'); aboutLink.className = 'calm-link'; aboutLink.textContent = 'About this project';
  links.append(helpLink, aboutLink);
  panel.append(name, calmPlay, cust, line, links);

  const fact = doc.createElement('div'); fact.className = 'calm-fact';
  const notes = doc.createElement('div'); notes.className = 'calm-notes';
  const done = doc.createElement('button'); done.className = 'calm-btn calm-done'; done.textContent = 'Done';
  title.append(panel, fact, notes, done);

  let customizing = false;
  function setCustomizing(v) {
    customizing = !!v;
    title.classList.toggle('calm-cust', customizing);
    (customizing ? done : calmPlay).focus({ preventScroll: true });
  }
  cust.addEventListener('click', () => setCustomizing(true));
  done.addEventListener('click', () => setCustomizing(false));
  return { panel, calmPlay, cust, done, fact, notes, helpLink, aboutLink, setCustomizing, isCustomizing: () => customizing };
}

test('calm start moveDoorsTo: reparents doors/storage, preserves Customize, Done, focus, Who picker, Back, Escape, Enter, fresh start, and dispose', async () => {
  const { doc, win, FakeMutationObserver } = createFakeDOM();
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevMO = globalThis.MutationObserver;
  globalThis.document = doc;
  globalThis.window = win;
  globalThis.MutationObserver = FakeMutationObserver;

  try {
    const { uiRoot, hud, title, card, body, foot, play, sw } = buildTitleScaffold(doc);
    uiRoot.className = 'unr-ui calm'; // desktop calm
    const tl = doc.createElement('div'); tl.className = 'hud-tl';
    tl.getBoundingClientRect = () => ({ bottom: 120, height: 60 });
    hud.classList.add('calm-hud');
    hud.append(tl);

    const year = makeFakeYear(null, false); // private window -> storage note shown
    let started = 0;
    const begun = [];
    const handle = createScreens(foot, {
      year,
      halls: FALLBACK_HALLS.map((h) => ({ ...h, name: h.label + ' Hall' })),
      rng: () => 0.15, // Great Basin
      start: () => { started++; title.hidden = true; hud.hidden = false; },
      begin: (hall, college) => {
        begun.push({ hall, college });
        if (hall && college) year.start(hall, college);
        else year.resume();
        title.hidden = true;
        hud.hidden = false;
      },
      chapter: () => null,
    });

    assert.equal(typeof handle.moveDoorsTo, 'function');
    const calm = buildCalmStart(doc, title);
    assert.equal(handle.moveDoorsTo(calm.panel, calm.calmPlay), true);
    // Idempotent second call
    assert.equal(handle.moveDoorsTo(calm.panel, calm.calmPlay), true);

    // Doors and storage note reparented to calm panel replacing Play, above Customize
    const doorYear = calm.panel.querySelector('.yr-door-year');
    const doorWalk = calm.panel.querySelector('.yr-door-walk');
    const storageNote = calm.panel.querySelector('.yr-storage-note');
    assert.ok(doorYear && doorWalk && storageNote);
    assert.equal(foot.querySelector('.yr-doors'), null, 'doors moved out of .title-foot');
    assert.equal(foot.querySelector('.yr-storage-note'), null, 'storage note moved out of .title-foot');
    assert.equal(calm.calmPlay.hidden, true, 'calm Play hidden');
    assert.equal(play.hidden, true, 'original Play remains hidden');
    assert.equal(calm.panel.classList.contains('yr-calm-mounted'), true);
    assert.equal(foot.classList.contains('yr-calm-foot'), true);
    assert.equal(calm.cust.hidden, false, 'Customize button preserved');
    assert.equal(calm.panel.children.indexOf(calm.panel.querySelector('.yr-doors')) < calm.panel.children.indexOf(calm.cust), true);
    assert.equal(doorYear.querySelector('.yr-door-title').textContent, FALLBACK_TEXT['door.year']);
    assert.equal(doorYear.querySelector('.yr-door-sub').textContent, FALLBACK_TEXT['door.year.sub']);
    assert.equal(doorWalk.querySelector('.yr-door-title').textContent, FALLBACK_TEXT['door.walk']);
    assert.equal(doorWalk.querySelector('.yr-door-sub').textContent, FALLBACK_TEXT['door.walk.sub']);
    assert.equal(storageNote.hidden, false);
    assert.equal(storageNote.textContent, FALLBACK_TEXT['off.storage']);

    // Initial calm start focus (start.show() calls calmPlay.focus) redirects to Door 1
    calm.calmPlay.focus({ preventScroll: true });
    assert.equal(doc.activeElement, doorYear);

    // Customize -> Done flow preserves focus and Enter handling
    calm.cust.click();
    assert.equal(title.classList.contains('calm-cust'), true);
    assert.equal(doc.activeElement, calm.done);
    // Enter on focused Done closes Customize and returns focus to Door 1
    win.dispatch('keydown', { key: 'Enter', target: calm.done });
    assert.equal(title.classList.contains('calm-cust'), false);
    assert.equal(doc.activeElement, doorYear);

    // Enter with body focus while in Customize clicks Done (never bypasses doors to start())
    calm.cust.click();
    doc.activeElement = doc.body;
    win.dispatch('keydown', { key: 'Enter', target: doc.body });
    assert.equal(title.classList.contains('calm-cust'), false);
    assert.equal(started, 0);
    assert.equal(begun.length, 0);
    assert.equal(doc.activeElement, doorYear);

    // Enter on Door 1 opens "Who are you?", sets .yr-who-active on .ui-title, moves look picker,
    // focuses Move in, and survives MutationObserver class notifications
    win.dispatch('keydown', { key: 'Enter', target: doorYear });
    assert.equal(title.classList.contains('yr-who-active'), true);
    assert.equal(card.classList.contains('yr-who-open'), true);
    assert.equal(uiRoot.querySelector('.yr-look-host').contains(sw), true);
    const whoGo = uiRoot.querySelector('.yr-who-go');
    assert.equal(doc.activeElement, whoGo);
    await Promise.resolve();
    assert.equal(title.classList.contains('yr-who-active'), true, 'MutationObserver class change must not close Who');
    assert.equal(uiRoot.querySelector('.yr-who').hidden, false);

    // Delayed calmPlay.focus() while Who is open keeps focus on Move in instead of stealing it
    calm.calmPlay.focus({ preventScroll: true });
    assert.equal(doc.activeElement, whoGo);

    // Back restores look picker, removes .yr-who-active, and returns focus to Door 1
    uiRoot.querySelector('.yr-who-back').click();
    assert.equal(title.classList.contains('yr-who-active'), false);
    assert.equal(card.classList.contains('yr-who-open'), false);
    assert.equal(body.contains(sw), true);
    assert.equal(doc.activeElement, doorYear);

    // Escape from Who also restores look picker and returns focus to Door 1
    doorYear.click();
    assert.equal(title.classList.contains('yr-who-active'), true);
    win.dispatch('keydown', { key: 'Escape', target: whoGo });
    assert.equal(title.classList.contains('yr-who-active'), false);
    assert.equal(body.contains(sw), true);
    assert.equal(doc.activeElement, doorYear);

    // Enter on Door 2 ("Just walk around") starts free walk without activating year HUD
    doorWalk.focus();
    win.dispatch('keydown', { key: 'Enter', target: doorWalk });
    assert.equal(started, 1);
    assert.equal(begun.length, 0);
    assert.equal(hud.querySelector('.yr-hud').hidden, true);

    // Return to title, fresh two-Enter start -> Move in -> calm HUD desktop anchor leaves --yr-top unset
    title.hidden = false;
    hud.hidden = true;
    await Promise.resolve();
    win.dispatch('keydown', { key: 'Enter', target: doc.body });
    assert.equal(title.classList.contains('yr-who-active'), true);
    win.dispatch('keydown', { key: 'Enter', target: doc.activeElement });
    assert.equal(begun.length, 1);
    assert.equal(begun[0].hall, 'great-basin');
    assert.equal(begun[0].college, 'unsure');
    assert.equal(title.classList.contains('yr-who-active'), false);
    assert.equal(body.contains(sw), true);
    await Promise.resolve();
    assert.equal(hud.querySelector('.yr-hud').hidden, false);
    assert.equal(hud.querySelector('.yr-title-card-wrap').hidden, false);
    assert.equal(hud.querySelector('.yr-hud-anchor').style.getPropertyValue('--yr-top'), '', 'calm desktop HUD uses CSS top-left gap, not .hud-tl measurement');

    // Opening checklist dismisses overlapping chapter title card cleanly
    hud.querySelector('.yr-chip').click();
    assert.equal(hud.querySelector('.yr-list').hidden, false);
    assert.equal(hud.querySelector('.yr-title-card-wrap').hidden, true);

    // dispose() restores calm Play, focus method, and classes cleanly
    handle.dispose();
    assert.equal(calm.calmPlay.hidden, false);
    assert.equal(Object.prototype.hasOwnProperty.call(calm.calmPlay, 'focus'), false);
    assert.equal(calm.panel.classList.contains('yr-calm-mounted'), false);
    assert.equal(play.hidden, false);
    assert.equal(Object.prototype.hasOwnProperty.call(play, 'focus'), false);
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.MutationObserver = prevMO;
  }
});

test('calm start resumed mid-August and post-August done starts', async () => {
  const { doc, win } = createFakeDOM();
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.document = doc;
  globalThis.window = win;

  try {
    // Mid-August resumed start
    {
      const { uiRoot, hud, title, foot } = buildTitleScaffold(doc);
      uiRoot.className = 'unr-ui calm compact is-mobile';
      const year = makeFakeYear({ hall: 'nye', college: 'engineering', ticks: 2, doneDate: null }, true);
      const begun = [];
      const handle = createScreens(foot, {
        year,
        halls: FALLBACK_HALLS.map((h) => ({ ...h, name: h.label + ' Hall' })),
        start: () => { title.hidden = true; hud.hidden = false; },
        begin: (hall, college) => {
          begun.push({ hall, college });
          year.resume();
          title.hidden = true;
          hud.hidden = false;
        },
        chapter: () => null,
      });
      const calm = buildCalmStart(doc, title);
      handle.moveDoorsTo(calm.panel, calm.calmPlay);

      const doorYear = calm.panel.querySelector('.yr-door-year');
      assert.equal(doorYear.dataset.mode, 'continue');
      assert.equal(doorYear.querySelector('.yr-door-title').textContent, 'Continue: August');
      assert.equal(doorYear.querySelector('.yr-door-sub').textContent, FALLBACK_TEXT['door.year.sub']);
      assert.equal(calm.panel.querySelector('.yr-storage-note').hidden, true);

      // Enter directly resumes without opening Who
      win.dispatch('keydown', { key: 'Enter', target: doc.body });
      assert.equal(begun.length, 1);
      assert.equal(begun[0].hall, undefined);
      assert.equal(begun[0].college, undefined);
      assert.equal(title.classList.contains('yr-who-active'), false);
      await Promise.resolve();
      assert.equal(hud.querySelector('.yr-hud').hidden, false);
      assert.equal(hud.querySelector('.yr-title-card-wrap').hidden, false);
      assert.match(hud.querySelector('.yr-tc-body').textContent, /Your boxes are in Nye Hall\./);
      assert.equal(hud.querySelector('.yr-chip').textContent, 'Aug · Pack Place');
      handle.dispose();
    }

    // Post-August completed start
    {
      const { uiRoot, hud, title, foot } = buildTitleScaffold(doc);
      uiRoot.className = 'unr-ui calm compact is-mobile';
      const year = makeFakeYear({ hall: 'nye', college: 'engineering', ticks: 4, doneDate: '2026-12-03' }, true);
      const handle = createScreens(foot, {
        year,
        start: () => { title.hidden = true; hud.hidden = false; },
        begin: () => { year.resume(); title.hidden = true; hud.hidden = false; },
        chapter: () => null,
      });
      const calm = buildCalmStart(doc, title);
      handle.moveDoorsTo(calm.panel, calm.calmPlay);

      const doorYear = calm.panel.querySelector('.yr-door-year');
      assert.equal(doorYear.dataset.mode, 'done');
      assert.equal(doorYear.querySelector('.yr-door-title').textContent, 'August · done');
      assert.equal(doorYear.querySelector('.yr-door-sub').textContent, FALLBACK_TEXT['next.soon']);

      doorYear.click();
      await Promise.resolve();
      assert.equal(hud.querySelector('.yr-hud').hidden, false);
      assert.equal(hud.querySelector('.yr-title-card-wrap').hidden, true);
      assert.equal(hud.querySelector('.yr-chip').textContent, 'August · done');
      handle.dispose();
    }
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

test('screens.css calm rules beat calm.css hide rules and keep chip/cards clear at 390x844 and 1440x900', () => {
  const screensCss = fs.readFileSync(SCREENS_CSS_PATH, 'utf8');
  const calmCss = fs.readFileSync(CALM_CSS_PATH, 'utf8');

  // Verify actual calm.css assumptions remain intact
  assert.match(calmCss, /\.unr-ui\.calm\s+\.calm-title:not\(\.calm-cust\)\s+\.title-col\s*\{\s*display:\s*none;/);
  assert.match(calmCss, /\.unr-ui\.calm\.compact\s*\{[^}]*--mm:\s*112px;[^}]*--k-gap:\s*12px;/);
  assert.match(calmCss, /\.unr-ui\.calm\.compact\s+\.calm-clock\s*\{[^}]*min-height:\s*44px;/);

  // Specificity >= (0,6,0) beats calm.css (0,5,0) regardless of stylesheet order
  assert.match(screensCss, /\.unr-ui\.calm\s+\.ui-title\.calm-title\.yr-who-active\s+\.title-col\s*\{\s*display:\s*flex;/);
  assert.match(screensCss, /\.unr-ui\.calm\.compact\s+\.ui-title\.calm-title\.yr-who-active\s+\.title-col\s*\{\s*display:\s*contents;/);
  assert.match(screensCss, /\.unr-ui\.calm\s+\.ui-title\.calm-title\.yr-who-active\s+\.calm-start[\s\S]*?\.calm-done\s*\{\s*display:\s*none;/);

  // Calm start doors keep >= 44px touch targets
  const calmDoorHeight = screensCss.match(/\.unr-ui\.calm\s+\.calm-start\.yr-calm-mounted\s+\.yr-door\s*\{[^}]*min-height:\s*(\d+)px;/);
  assert.ok(calmDoorHeight && Number(calmDoorHeight[1]) >= 44, 'calm door min-height >= 44px');

  // Desktop 1440x900: top-left anchor aligned with calm gap and capped clear of centered calm clock
  assert.match(screensCss, /\.unr-ui\.calm:not\(\.compact\)\s+\.yr-hud-anchor\s*\{[^}]*top:\s*calc\(var\(--sat\)\s*\+\s*var\(--k-gap,\s*16px\)\);[^}]*max-width:\s*min\(380px,\s*calc\(50vw\s*-\s*170px/);
  const desktopCardTop = screensCss.match(/\.unr-ui\.calm:not\(\.compact\)\s+\.yr-title-card-wrap\s*\{[^}]*top:\s*calc\(var\(--sat\)\s*\+\s*(\d+)px\);/);
  assert.ok(desktopCardTop && Number(desktopCardTop[1]) >= 108, 'desktop title card clears calm clock (y<=56) and social dock');

  // Phone 390x844: portrait anchor clamped below minimap (12+112=124) + place label (~174), clears chat pill and calm Menu
  assert.match(screensCss, /\.unr-ui\.calm\.compact\s+\.calm-hud\.calm-menu-open\s+\.yr-hud\s*\{[^}]*visibility:\s*hidden;/);
  const phoneAnchorTop = screensCss.match(/@media\s*\(orientation:\s*portrait\)\s*\{\s*\.unr-ui\.calm\.compact\s+\.yr-hud-anchor\s*\{\s*top:\s*calc\(var\(--sat\)\s*\+\s*(\d+)px\);/);
  assert.ok(phoneAnchorTop && Number(phoneAnchorTop[1]) >= 176, 'portrait calm checklist top stays clear of minimap + place label');
  const phoneChatBottom = screensCss.match(/\.unr-ui\.calm\.is-mobile\s+\.ui-hud\.has-chat\s+\.yr-hud-anchor\s*\{\s*bottom:\s*calc\(var\(--sab\)\s*\+\s*(\d+)px\);/);
  assert.ok(phoneChatBottom && Number(phoneChatBottom[1]) >= 284, 'mobile calm chip clears collapsed chat pill (236+44=280)');
  const phoneCardTop = screensCss.match(/\.unr-ui\.calm\s+\.yr-title-card-wrap\s*\{\s*top:\s*calc\(var\(--sat\)\s*\+\s*(\d+)px\);/);
  assert.ok(phoneCardTop && Number(phoneCardTop[1]) >= 190 && Number(phoneCardTop[1]) <= 240, 'portrait phone title card sits in safe band');
});

test('createScreens onSync: closes stale Who modal, closes finished title card without say/done ceremony, and clears say line on chapter switch', async () => {
  const { doc, win } = createFakeDOM();
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.document = doc;
  globalThis.window = win;
  try {
    // 1. Stale "Who are you?" modal closes when another tab starts the year
    {
      const { hud, title, foot } = buildTitleScaffold(doc);
      const year = makeFakeYear(null, true);
      const handle = createScreens(foot, {
        year,
        start: () => { title.hidden = true; hud.hidden = false; },
        begin: () => {},
        chapter: () => null,
      });
      foot.querySelector('.yr-door-year').click();
      assert.equal(title.classList.contains('yr-who-active'), true, 'Who modal opened');
      year.syncTo({ hall: 'argenta', college: 'engineering', ticks: 1, doneDate: null });
      assert.equal(title.classList.contains('yr-who-active'), false, 'Who modal closes on sync');
      assert.equal(foot.querySelector('.yr-door-year').dataset.mode, 'continue');
      handle.dispose();
    }

    // 2. Sync to finished chapter closes title card without say line or completion card; switching chapters clears sayEl
    {
      const { hud, title, foot } = buildTitleScaffold(doc);
      const year = makeFakeYear({ hall: 'argenta', college: 'engineering', ticks: 1, doneDate: null }, true);
      const handle = createScreens(foot, {
        year,
        start: () => { title.hidden = true; hud.hidden = false; },
        begin: () => { year.resume(); title.hidden = true; hud.hidden = false; },
        chapter: () => null,
      });
      foot.querySelector('.yr-door-year').click();
      await Promise.resolve();
      assert.equal(hud.querySelector('.yr-title-card-wrap').hidden, false, 'title card open on resume');

      // Another tab finishes August -> sync closes title card, shows no say line and no done card
      year.syncTo({ hall: 'argenta', college: 'engineering', ticks: 4, doneDate: '2026-08-20' });
      assert.equal(hud.querySelector('.yr-title-card-wrap').hidden, true, 'title card closed when finished elsewhere');
      assert.equal(hud.querySelector('.yr-done-wrap').hidden, true, 'no completion card for another tab');
      assert.equal(hud.querySelector('.yr-say').hidden, true, 'no say line for synced steps');
      assert.equal(hud.querySelector('.yr-chip').textContent, 'August · done');
      handle.dispose();
    }

    // 3. Local tick shows say line, then another tab switches to a different run -> HUD hides and sayEl is cleared
    {
      const { hud, title, foot } = buildTitleScaffold(doc);
      const year = makeFakeYear({ hall: 'argenta', college: 'engineering', ticks: 1, doneDate: null }, true);
      const handle = createScreens(foot, {
        year,
        start: () => { title.hidden = true; hud.hidden = false; },
        begin: () => { year.resume(); title.hidden = true; hud.hidden = false; },
        chapter: () => null,
      });
      foot.querySelector('.yr-door-year').click();
      await Promise.resolve();
      year.earnTick(2);
      assert.equal(hud.querySelector('.yr-say').hidden, false, 'local tick shows say line');
      year.syncTo({ hall: 'nye', college: 'business', ticks: 0, doneDate: null });
      assert.equal(hud.querySelector('.yr-hud').hidden, true, 'HUD hidden on different run sync');
      assert.equal(hud.querySelector('.yr-say').hidden, true, 'say line cleared when chapter closes on sync');
      handle.dispose();
    }

    // 4. Real createYear + createScreens: FIFO late removal + same-hall/college restart closes HUD instead of leaving a zombie HUD
    {
      const { hud, title, foot } = buildTitleScaffold(doc);
      const store = new Map();
      const listeners = [];
      const queue = [];
      const storage = {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem(k, v) {
          const oldValue = store.has(k) ? store.get(k) : null;
          store.set(k, String(v));
          queue.push({ key: k, oldValue, newValue: String(v) });
        },
        removeItem(k) {
          const oldValue = store.has(k) ? store.get(k) : null;
          store.delete(k);
          queue.push({ key: k, oldValue, newValue: null });
        },
      };
      const yearA = createYear({ storage, on: () => {} });
      const yearB = createYear({ storage, on: (type, fn) => { if (type === 'storage') listeners.push(fn); } });
      yearA.start('argenta', 'engineering');
      // Advance A to ticks: 1 and flush into B
      yearA.sample({ x: 0, z: 0, onFoot: true, nowMs: 1000, inside: false, outside: true, sunset: false });
      yearA.sample({ x: 0, z: 0, onFoot: true, nowMs: 1200, inside: true, outside: false, sunset: false });
      queue.length = 0;
      yearB.takeIn(false);

      const handle = createScreens(foot, {
        year: yearB,
        start: () => { title.hidden = true; hud.hidden = false; },
        begin: () => { yearB.resume(); title.hidden = true; hud.hidden = false; },
        chapter: () => null,
      });
      foot.querySelector('.yr-door-year').click();
      await Promise.resolve();
      assert.equal(hud.querySelector('.yr-hud').hidden, false, 'HUD visible while playing in tab B');

      // Tab A resets and restarts with the exact same hall & college before Tab B receives FIFO storage events
      yearA.reset();
      yearA.start('argenta', 'engineering');
      while (queue.length) {
        const ev = queue.shift();
        for (const fn of listeners) fn(ev);
      }
      assert.equal(yearB.state.ticks, 0);
      assert.equal(hud.querySelector('.yr-hud').hidden, true, 'HUD hidden after late removal + same-hall/college restart');
      assert.equal(hud.querySelector('.yr-say').hidden, true, 'say line hidden after late removal');
      assert.equal(foot.querySelector('.yr-door-year').dataset.mode, 'continue', 'door reflects the restarted run');
      handle.dispose();
    }
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});
