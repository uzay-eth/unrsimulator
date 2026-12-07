import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { previewText as PREVIEW_TEXT, balloonFact as BALLOON_FACT } from '../september/chapter.js';
import { FALLBACK_HALLS, FALLBACK_COLLEGES, FALLBACK_TEXT, MONTHS } from './text.js';
import {
  SEPT_TEXT,
  SEPT_FALLBACK_TEXT,
  CHAPTER_TWO_MONTH,
  CHAPTER_TWO_SHORT,
  sfmt,
  isSeptState,
  isAugustDone,
  isSeptDone,
  septSayIdForTick,
  formatBellSeconds,
  formatBellClock,
  septDoorState,
  septChecklistItems,
  septYearPageRows,
  septChipPlaceName,
} from './september-text.js';
import { createScreens } from './screens.js';

const COPY_DOC = path.resolve(import.meta.dirname, '../../../docs/year/september/UI-COPY.md');
const SEPT_CSS_PATH = path.resolve(import.meta.dirname, './september.css');
const SCREENS_DIR = import.meta.dirname;

// ---- Minimal DOM harness matching screens.test.mjs for deterministic Node UI tests ----
function createFakeDOM() {
  class FakeClassList {
    constructor(el) { this.el = el; this.set = new Set(); }
    _sync() { this.el._className = [...this.set].join(' '); }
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
      let got = el.getAttribute(name);
      if (got === null && name.startsWith('data-')) {
        const key = name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        if (Object.prototype.hasOwnProperty.call(el.dataset, key)) got = String(el.dataset[key]);
      }
      if (val === undefined) { if (got === null) return false; }
      else if (got !== val) return false;
    }
    return true;
  }

  function matchChain(el, sel) {
    const chain = sel.trim().split(/\s+/).filter(Boolean);
    if (!chain.length || !matchSingle(el, chain[chain.length - 1])) return false;
    let cur = el.parentElement;
    for (let i = chain.length - 2; i >= 0; i--) {
      while (cur && (cur.nodeType !== 1 || !matchSingle(cur, chain[i]))) cur = cur.parentElement;
      if (!cur) return false;
      cur = cur.parentElement;
    }
    return true;
  }

  function matchesSelector(el, sel) {
    return sel.split(',').some((part) => matchChain(el, part));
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
    set hidden(v) { this._hidden = !!v; }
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
  return { doc, win };
}

function withDOM(fn) {
  const { doc, win } = createFakeDOM();
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.document = doc;
  globalThis.window = win;
  return Promise.resolve()
    .then(() => fn({ doc, win }))
    .finally(() => {
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
    });
}

function buildScaffold(doc, { calm = false, compact = true } = {}) {
  const uiRoot = doc.createElement('div');
  uiRoot.className = ['unr-ui', calm ? 'calm' : '', compact ? 'compact is-mobile' : ''].filter(Boolean).join(' ');
  const hud = doc.createElement('div'); hud.className = calm ? 'ui-hud calm-hud' : 'ui-hud'; hud.hidden = true;
  const title = doc.createElement('div'); title.className = calm ? 'ui-title calm-title' : 'ui-title';
  const card = doc.createElement('div'); card.className = 'title-card';
  const body = doc.createElement('div'); body.className = 'title-body';
  const row = doc.createElement('div'); row.className = 'cust-row';
  const sw = doc.createElement('button'); sw.className = 'swatch'; sw.setAttribute('aria-pressed', 'true'); sw.style.setProperty('--c', '#003366');
  row.append(sw);
  body.append(row);
  const foot = doc.createElement('div'); foot.className = 'title-foot';
  const play = doc.createElement('button'); play.className = 'btn btn-primary btn-play';
  foot.append(play);
  card.append(body, foot);
  title.append(card);

  let panel = null;
  let calmPlay = null;
  if (calm) {
    panel = doc.createElement('div'); panel.className = 'calm-start';
    calmPlay = doc.createElement('button'); calmPlay.className = 'calm-btn calm-btn-main'; calmPlay.textContent = 'Play';
    const cust = doc.createElement('button'); cust.className = 'calm-btn'; cust.textContent = 'Customize';
    panel.append(calmPlay, cust);
    title.append(panel);
  }

  uiRoot.append(hud, title);
  doc.body.append(uiRoot);
  return { uiRoot, hud, title, card, body, foot, play, panel, calmPlay };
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
  et.startSeptember = () => {
    if (!st) return;
    if (st.month !== 2) {
      st = { month: 2, hall: st.hall, college: st.college, ticks: 0, doneDate: null, augustDate: st.doneDate };
    }
    et.dispatchEvent(new CustomEvent('chapter', { detail: { ...st } }));
  };
  et.reset = () => { st = null; };
  et.earnTick = (n, doneDate = '2026-12-03') => {
    if (!st) return;
    const max = st.month === 2 ? 3 : 4;
    st = { ...st, ticks: n, doneDate: n >= max ? doneDate : null };
    et.dispatchEvent(new CustomEvent('tick', { detail: { ...st } }));
    if (n >= max) et.dispatchEvent(new CustomEvent('done', { detail: { ...st } }));
  };
  return et;
}

function makeSeptAdapter({ building = 'William Pennington Engineering Building', unsure = false } = {}) {
  return {
    lines: [
      unsure
        ? PREVIEW_TEXT['ch2.t1.unsure']
        : PREVIEW_TEXT['ch2.t1'].replace('{building}', building),
      PREVIEW_TEXT['ch2.t2'],
      PREVIEW_TEXT['ch2.t3'],
    ],
    target: (k) => [
      { x: 1, z: 1, label: building, building, say: unsure ? 'ch2.say.advising' : 'ch2.say.building' },
      { x: 2, z: 2, label: 'Mathewson-IGT Knowledge Center', building: 'Mathewson-IGT Knowledge Center', say: 'ch2.say.kc' },
      { x: 3, z: 3, label: 'Rancho San Rafael Regional Park', building: null, say: 'ch2.say.park' },
    ][k] || null,
  };
}

// ---- 1. UI-COPY inventory parity & no duplicated draft narrative ----
test('SEPT_TEXT matches every new UI-only string inventoried in docs/year/september/UI-COPY.md verbatim', () => {
  const md = fs.readFileSync(COPY_DOC, 'utf8');
  const section = md.split(/^## Checked chapter preview strings/m)[0];
  const expected = new Map();
  for (const line of section.split(/\r?\n/)) {
    if (!line.startsWith('|')) continue;
    const cols = line.split('|').slice(1, -1).map((c) => c.trim());
    if (cols.length < 2) continue;
    const id = cols[0].replace(/^`|`$/g, '');
    if (!id || id === 'id' || /^-+$/.test(id)) continue;
    expected.set(id, cols[1]);
  }
  assert.deepEqual([...expected.keys()].sort(), Object.keys(SEPT_TEXT).sort());
  for (const [id, text] of expected) {
    assert.equal(SEPT_TEXT[id], text, `mismatch for "${id}"`);
    assert.equal(text.includes('!'), false, `exclamation mark forbidden in "${id}"`);
    assert.equal(/\b(epic|legendary)\b/i.test(text), false, `hype word forbidden in "${id}"`);
    assert.equal(/\b(balloon|labor day|19\d\d|20\d\d|five stories)\b/i.test(text), false, `narrative belongs in chapter previewText/fact: "${id}"`);
  }
  // Ensure screens does not duplicate ch2.body or ch2.say.* draft narrative
  for (const forbidden of ['ch2.body', 'ch2.say.building', 'ch2.say.advising', 'ch2.say.kc', 'ch2.say.park']) {
    assert.equal(forbidden in SEPT_TEXT, false);
    assert.equal(forbidden in SEPT_FALLBACK_TEXT, false);
  }
  assert.equal(SEPT_TEXT['sept.mon'], CHAPTER_TWO_SHORT);
});

// ---- 2. Pure September helpers ----
test('september-text pure helpers handle previewText lookup, doors, checklist, year rows, say IDs, and bell clock', () => {
  assert.equal(sfmt(PREVIEW_TEXT, 'ch2.body'), PREVIEW_TEXT['ch2.body']);
  assert.equal(sfmt(null, 'ch2.body'), '');
  assert.equal(sfmt(PREVIEW_TEXT, 'ch2.t3.wait', { m: 14 }), 'Dawn is in 14 min.');
  assert.equal(sfmt(null, 'ch2.t3.wait', { m: 14 }), '');

  assert.equal(septSayIdForTick(1, 'engineering'), 'ch2.say.building');
  assert.equal(septSayIdForTick(1, 'unsure'), 'ch2.say.advising');
  assert.equal(septSayIdForTick(2, 'engineering'), 'ch2.say.kc');
  assert.equal(septSayIdForTick(3, 'engineering'), 'ch2.say.park');
  assert.equal(septSayIdForTick(0, 'engineering'), null);

  assert.equal(septDoorState(null, PREVIEW_TEXT, null), null);
  assert.equal(septDoorState(null, PREVIEW_TEXT, { hall: 'nye', college: 'engineering', ticks: 2, doneDate: null }), null);

  const augDone = { hall: 'nye', college: 'engineering', ticks: 4, doneDate: '2026-12-03' };
  assert.equal(isAugustDone(augDone), true);
  assert.deepEqual(septDoorState(null, PREVIEW_TEXT, augDone), {
    mode: 'start-september',
    title: 'Start September',
    sub: 'August · done',
  });

  const midSept = { month: 2, hall: 'nye', college: 'engineering', ticks: 1, doneDate: null, augustDate: '2026-12-03' };
  assert.equal(isSeptState(midSept), true);
  assert.equal(isSeptDone(midSept), false);
  assert.deepEqual(septDoorState(null, PREVIEW_TEXT, midSept), {
    mode: 'continue',
    title: 'Continue: September',
    sub: FALLBACK_TEXT['door.year.sub'],
  });

  const doneSept = { month: 2, hall: 'nye', college: 'engineering', ticks: 3, doneDate: '2026-12-04', augustDate: '2026-12-03' };
  assert.equal(isSeptDone(doneSept), true);
  assert.deepEqual(septDoorState(null, PREVIEW_TEXT, doneSept), {
    mode: 'done',
    title: 'September · done',
    sub: 'October opens soon.',
  });

  const custom = septChecklistItems(PREVIEW_TEXT, midSept, { lines: ['Step A', 'Step B', 'Step C'] });
  assert.deepEqual(custom, [
    { tick: 1, text: 'Step A', state: 'done' },
    { tick: 2, text: 'Step B', state: 'now' },
    { tick: 3, text: 'Step C', state: 'next' },
  ]);
  const unsurePreview = septChecklistItems(PREVIEW_TEXT, { month: 2, hall: 'nye', college: 'unsure', ticks: 0, doneDate: null });
  assert.equal(unsurePreview[0].text, PREVIEW_TEXT['ch2.t1.unsure']);
  assert.equal(unsurePreview[1].text, PREVIEW_TEXT['ch2.t2']);
  assert.equal(unsurePreview[2].text, PREVIEW_TEXT['ch2.t3']);

  assert.equal(MONTHS.length, 10);
  const rowsReady = septYearPageRows(null, PREVIEW_TEXT, augDone);
  assert.equal(rowsReady[0].status, 'done');
  assert.equal(rowsReady[0].text, 'August: Move-in, done on 2026-12-03');
  assert.equal(rowsReady[1].status, 'ready');
  assert.equal(rowsReady[1].text, 'September: Up at dawn');
  assert.equal(rowsReady[2].text, 'October: opens soon');

  const rowsMid = septYearPageRows(null, PREVIEW_TEXT, midSept);
  assert.equal(rowsMid[0].status, 'done');
  assert.equal(rowsMid[0].text, 'August: Move-in, done on 2026-12-03');
  assert.equal(rowsMid[1].status, 'now');
  assert.equal(rowsMid[1].text, 'September: Up at dawn, now');

  const rowsDone = septYearPageRows(null, PREVIEW_TEXT, doneSept);
  assert.equal(rowsDone[0].status, 'done');
  assert.equal(rowsDone[0].text, 'August: Move-in, done on 2026-12-03');
  assert.equal(rowsDone[1].status, 'done');
  assert.equal(rowsDone[1].text, 'September: Up at dawn, done on 2026-12-04');
  assert.equal(rowsDone[2].status, 'soon');

  assert.equal(formatBellSeconds(null), null);
  assert.equal(formatBellSeconds(NaN), null);
  assert.equal(formatBellSeconds(-2), 0);
  assert.equal(formatBellSeconds(0), 0);
  assert.equal(formatBellSeconds(0.1), 1);
  assert.equal(formatBellSeconds(95.2), 96);
  assert.equal(formatBellClock(96), '1:36');
  assert.equal(formatBellClock(5), '0:05');
  assert.equal(formatBellClock(0), '0:00');
  assert.equal(septChipPlaceName(null, { ticks: 0, college: 'unsure' }), 'Advising Center');
  assert.equal(septChipPlaceName(null, { ticks: 0, college: 'engineering' }, { building: 'Engineering Building' }), 'Engineering Building');
  assert.equal(septChipPlaceName(null, { ticks: 1 }), 'Knowledge Center');
  assert.equal(septChipPlaceName(null, { ticks: 2 }), 'Rancho San Rafael');
  assert.equal(sfmt(PREVIEW_TEXT, 'ch2.kicker'), `${CHAPTER_TWO_MONTH} · 2 of 10`);
});

// ---- 3. Full August -> September lifecycle with checked previewText & balloonFact ----
test('August -> Start September (Year page) -> checked title/body, bell countdown & Retry, along-the-way captions, Skip to dawn, done & Your year, reset', () => withDOM(async ({ doc, win }) => {
  const { uiRoot, hud, title, foot } = buildScaffold(doc, { calm: true, compact: true });
  const year = makeFakeYear(null, true);
  let chAdapter = null;
  let septStarts = 0;
  let retries = 0;
  let dawnSkips = 0;
  let retryEmitsChapter = true;

  const handle = createScreens(foot, {
    year,
    halls: FALLBACK_HALLS.map((h) => ({ ...h, name: h.label + ' Hall' })),
    colleges: FALLBACK_COLLEGES.map((c) => ({ ...c, building: c.id === 'engineering' ? 'William Pennington Engineering Building' : c.label })),
    rng: () => 0.65, // Nye
    start: () => { title.hidden = true; hud.hidden = false; },
    begin: (hall, college) => {
      if (hall && college) year.start(hall, college);
      else year.resume();
      chAdapter = {
        target: (k) => [
          { x: 0, z: 0, label: 'John Mackay statue', building: null },
          { x: 1, z: 1, label: 'William Pennington Engineering Building', building: 'William Pennington Engineering Building' },
          { x: 2, z: 2, label: 'Argenta Hall', building: 'Argenta Hall' },
          { x: 3, z: 3, label: 'Manzanita Lake', building: null },
        ][k] || null,
      };
      title.hidden = true;
      hud.hidden = false;
    },
    chapter: () => chAdapter,
    september: {
      broomEnabled: true,
      fact: BALLOON_FACT,
      text: PREVIEW_TEXT,
      start: () => {
        septStarts++;
        chAdapter = makeSeptAdapter();
        year.startSeptember();
        title.hidden = true;
        hud.hidden = false;
      },
      retryBell: () => {
        retries++;
        if (retryEmitsChapter) year.resume();
      },
      skipDawn: () => { dawnSkips++; },
    },
  });

  // Start fresh August and pick engineering
  foot.querySelector('.yr-door-year').click();
  uiRoot.querySelector('.yr-chips-college [data-value="engineering"]').click();
  uiRoot.querySelector('.yr-who-go').click();
  await Promise.resolve();

  // Mid-August stays unchanged
  assert.equal(uiRoot.querySelector('.yr-tc-title').textContent, 'Move-in');
  assert.equal(uiRoot.querySelector('.yr-month').textContent, 'August');
  assert.equal(uiRoot.querySelector('.yr-hud').classList.contains('yr-sept-on'), true);
  assert.equal(uiRoot.querySelector('.yr-bell-bar').hidden, true);
  assert.equal(uiRoot.querySelector('.yr-dawn-bar').hidden, true);

  // Complete August ticks 1..4
  year.earnTick(1);
  year.earnTick(2);
  year.earnTick(3);
  year.earnTick(4, '2026-12-03');

  // August completion card shows Start September + Your year + Keep walking (no false "September opens soon")
  assert.equal(uiRoot.querySelector('.yr-done-wrap').hidden, false);
  assert.equal(uiRoot.querySelector('.yr-done-title').textContent, "That's August.");
  assert.equal(uiRoot.querySelector('.yr-done-body').hidden, true);
  assert.equal(uiRoot.querySelector('.yr-done-sept').hidden, false);
  assert.equal(uiRoot.querySelector('.yr-done-sept').textContent, 'Start September');
  assert.equal(uiRoot.querySelector('.yr-done-year').textContent, 'Your year');
  assert.equal(foot.querySelector('.yr-door-year').dataset.mode, 'start-september');
  assert.equal(foot.querySelector('.yr-door-year .yr-door-title').textContent, 'Start September');

  // Open Year page from completion card -> August done + September ready with Start September + Tab trap
  uiRoot.querySelector('.yr-done-year').click();
  assert.equal(uiRoot.querySelector('.yr-year-modal').hidden, false);
  const rows = uiRoot.querySelectorAll('.yr-year-row');
  assert.equal(rows.length, 10);
  assert.equal(rows[0].dataset.status, 'done');
  assert.equal(rows[0].querySelector('.yr-year-text').textContent, 'August: Move-in, done on 2026-12-03');
  assert.equal(rows[1].dataset.status, 'ready');
  assert.equal(rows[1].querySelector('.yr-year-text').textContent, 'September: Up at dawn');
  const yearSeptBtn = rows[1].querySelector('.yr-year-sept');
  assert.ok(yearSeptBtn && !yearSeptBtn.hidden);
  assert.equal(yearSeptBtn.textContent, 'Start September');

  const yearClose = uiRoot.querySelector('.yr-year-card .yr-close-btn');
  const resetBtn = uiRoot.querySelector('.yr-reset-btn');
  assert.equal(doc.activeElement, yearClose);
  win.dispatch('keydown', { key: 'Tab' });
  assert.equal(doc.activeElement, yearSeptBtn);
  win.dispatch('keydown', { key: 'Tab' });
  assert.equal(doc.activeElement, resetBtn);
  win.dispatch('keydown', { key: 'Tab', shiftKey: true });
  assert.equal(doc.activeElement, yearSeptBtn);

  // Start September from Year page modal
  yearSeptBtn.click();
  assert.equal(septStarts, 1);
  assert.equal(uiRoot.querySelector('.yr-year-modal').hidden, true);
  assert.equal(hud.classList.contains('yr-has-modal'), false);
  await Promise.resolve();

  // Up at dawn title card renders checked ch2.kicker / ch2.title / ch2.body from opts.september.text
  assert.equal(uiRoot.querySelector('.yr-month').textContent, 'September');
  assert.equal(uiRoot.querySelector('.yr-title-card-wrap').hidden, false);
  assert.equal(uiRoot.querySelector('.yr-title-card').getAttribute('aria-label'), 'Up at dawn');
  assert.equal(uiRoot.querySelector('.yr-tc-kicker').textContent, PREVIEW_TEXT['ch2.kicker']);
  assert.equal(uiRoot.querySelector('.yr-tc-title').textContent, PREVIEW_TEXT['ch2.title']);
  assert.equal(uiRoot.querySelector('.yr-tc-body').hidden, false);
  assert.equal(uiRoot.querySelector('.yr-tc-body').textContent, PREVIEW_TEXT['ch2.body']);

  // Step 1 countdown + Sep chip
  handle.update({ distance: 240.4, atLake: false, minutesToSunset: 0, moving: false, bellSeconds: 95.2, atPark: false });
  assert.equal(uiRoot.querySelector('.yr-chip-place').textContent, 'William Pennington Engineering Building');
  assert.equal(uiRoot.querySelector('.yr-chip-dist').textContent, ' · 240 m');
  assert.equal(uiRoot.querySelector('.yr-chip-ride').hidden, true);
  assert.match(uiRoot.querySelector('.yr-chip').getAttribute('aria-label'), /^Sep · William Pennington Engineering Building · 240 m\./);
  assert.equal(uiRoot.querySelector('.yr-bell-bar').hidden, false);
  assert.equal(uiRoot.querySelector('.yr-bell-time').textContent, 'Bell in 1:36');
  assert.equal(uiRoot.querySelector('.yr-bell-retry').hidden, true);
  assert.equal(uiRoot.querySelector('.yr-sunset-bar').hidden, true);
  assert.equal(uiRoot.querySelector('.yr-dawn-bar').hidden, true);

  // Moving dismisses Up at dawn card
  handle.update({ distance: 235, atLake: false, minutesToSunset: 0, moving: true, bellSeconds: 94.1, atPark: false });
  assert.equal(uiRoot.querySelector('.yr-title-card-wrap').hidden, true);
  assert.equal(uiRoot.querySelector('.yr-chip-hint').hidden, false);

  // Open 3-step checklist: adapter lines + live bell countdown
  uiRoot.querySelector('.yr-chip').click();
  assert.equal(uiRoot.querySelector('.yr-chip-hint').hidden, true);
  assert.equal(uiRoot.querySelector('.yr-list').getAttribute('aria-label'), 'Up at dawn');
  assert.equal(uiRoot.querySelector('.yr-list-kicker').textContent, 'September · 2 of 10');
  assert.equal(uiRoot.querySelector('.yr-list-title').textContent, 'Up at dawn');
  const listItems = uiRoot.querySelectorAll('.yr-list-item');
  assert.equal(listItems.length, 3);
  assert.equal(listItems[0].querySelector('.yr-list-text').textContent, 'Walk to William Pennington Engineering Building');
  assert.equal(listItems[1].querySelector('.yr-list-text').textContent, 'Find the Mathewson-IGT Knowledge Center');
  assert.equal(listItems[2].querySelector('.yr-list-text').textContent, 'Be in Rancho San Rafael Regional Park at dawn');
  assert.equal(listItems[0].querySelector('.yr-list-bell-time').textContent, 'Bell in 1:35');
  assert.equal(listItems[0].querySelector('.yr-list-retry'), null);

  // Miss the bell -> missed copy + Retry appears in both HUD bar and checklist
  handle.update({ distance: 120, atLake: false, minutesToSunset: 0, moving: false, bellSeconds: 0, atPark: false });
  assert.equal(uiRoot.querySelector('.yr-bell-bar').classList.contains('is-missed'), true);
  assert.equal(uiRoot.querySelector('.yr-bell-missed').textContent, 'Missed the bell.');
  assert.equal(uiRoot.querySelector('.yr-bell-missed').getAttribute('role'), 'status');
  assert.equal(uiRoot.querySelector('.yr-bell-retry').hidden, false);
  assert.equal(uiRoot.querySelector('.yr-list-bell-missed').textContent, 'Missed the bell.');
  assert.ok(uiRoot.querySelector('.yr-list-retry'));

  // Retry from checklist closes checklist, calls retryBell(), and does NOT reopen Up at dawn card even if chapter emits
  uiRoot.querySelector('.yr-list-retry').click();
  assert.equal(retries, 1);
  assert.equal(uiRoot.querySelector('.yr-list').hidden, true);
  assert.equal(uiRoot.querySelector('.yr-title-card-wrap').hidden, true);
  assert.equal(uiRoot.querySelector('.yr-bell-bar').hidden, true);

  // Fresh timer arrives on update; test HUD Retry when retryBell does NOT emit chapter
  handle.update({ distance: 250, atLake: false, minutesToSunset: 0, moving: false, bellSeconds: 120, atPark: false });
  assert.equal(uiRoot.querySelector('.yr-bell-bar').hidden, false);
  assert.equal(uiRoot.querySelector('.yr-bell-time').textContent, 'Bell in 2:00');
  assert.equal(uiRoot.querySelector('.yr-bell-retry').hidden, true);
  retryEmitsChapter = false;
  handle.update({ distance: 90, atLake: false, minutesToSunset: 0, moving: false, bellSeconds: 0, atPark: false });
  uiRoot.querySelector('.yr-bell-retry').click();
  assert.equal(retries, 2);
  handle.update({ distance: 250, atLake: false, minutesToSunset: 0, moving: false, bellSeconds: 119.3, atPark: false });
  assert.equal(uiRoot.querySelector('.yr-bell-time').textContent, 'Bell in 2:00');

  // Tick 1 (college before bell) -> bell bar hides, verified ch2.say.building caption renders
  year.earnTick(1);
  assert.equal(uiRoot.querySelector('.yr-bell-bar').hidden, true);
  assert.equal(uiRoot.querySelector('.yr-say').hidden, false);
  assert.equal(uiRoot.querySelector('.yr-say').textContent, PREVIEW_TEXT['ch2.say.building']);
  handle.update({ distance: 160, atLake: false, minutesToSunset: 0, moving: true, bellSeconds: 0, atPark: false });
  assert.equal(uiRoot.querySelector('.yr-chip-place').textContent, 'Knowledge Center');
  assert.equal(uiRoot.querySelector('.yr-chip-dist').textContent, ' · 160 m');
  assert.equal(uiRoot.querySelector('.yr-chip-ride').hidden, true);

  // Tick 2 (Knowledge Center) -> verified ch2.say.kc library fact renders
  year.earnTick(2);
  assert.equal(uiRoot.querySelector('.yr-say').hidden, false);
  assert.equal(uiRoot.querySelector('.yr-say').textContent, PREVIEW_TEXT['ch2.say.kc']);
  handle.update({ distance: 410, atLake: false, minutesToSunset: 0, moving: true, bellSeconds: 0, atPark: false });
  const parkGuide = 'Broom allowed. Get off to finish.';
  assert.equal(uiRoot.querySelector('.yr-chip-place').textContent, 'Rancho San Rafael');
  assert.equal(uiRoot.querySelector('.yr-chip-dist').textContent, ' · 410 m');
  assert.equal(uiRoot.querySelector('.yr-chip-ride').hidden, false);
  assert.equal(uiRoot.querySelector('.yr-chip-ride').textContent, parkGuide);
  assert.equal(uiRoot.querySelector('.yr-chip').getAttribute('aria-label'), `Sep · Rancho San Rafael · 410 m. ${parkGuide} Tap for the list`);
  assert.equal(uiRoot.querySelector('.yr-dawn-bar').hidden, true);

  // Enter park with minutes=0 -> Skip to dawn is STILL visible (wait text hidden)
  handle.update({ distance: 0, atLake: false, minutesToSunset: 0, moving: false, bellSeconds: 0, atPark: true });
  assert.equal(uiRoot.querySelector('.yr-dawn-bar').hidden, false);
  assert.equal(uiRoot.querySelector('.yr-dawn-wait').hidden, true);
  assert.equal(uiRoot.querySelector('.yr-dawn-btn').textContent, 'Skip to dawn');

  // When dawn wait minutes are supplied, Dawn is in {m} min. renders alongside Skip to dawn in HUD & checklist
  handle.update({ distance: 0, atLake: false, minutesToSunset: 34, moving: false, bellSeconds: 0, atPark: true });
  assert.equal(uiRoot.querySelector('.yr-dawn-wait').hidden, false);
  assert.equal(uiRoot.querySelector('.yr-dawn-wait').textContent, 'Dawn is in 34 min.');
  uiRoot.querySelector('.yr-chip').click();
  assert.equal(uiRoot.querySelector('.yr-list-dawn-wait').textContent, 'Dawn is in 34 min.');
  assert.equal(uiRoot.querySelector('.yr-list-skip-dawn').textContent, 'Skip to dawn');

  // Leave park -> both HUD bar and checklist Skip to dawn immediately hide
  handle.update({ distance: 25, atLake: false, minutesToSunset: 34, moving: true, bellSeconds: 0, atPark: false });
  assert.equal(uiRoot.querySelector('.yr-dawn-bar').hidden, true);
  assert.equal(uiRoot.querySelector('.yr-list-skip-dawn'), null);

  // Re-enter park and tap Skip to dawn
  handle.update({ distance: 0, atLake: false, minutesToSunset: 0, moving: false, bellSeconds: 0, atPark: true });
  uiRoot.querySelector('.yr-dawn-btn').click();
  assert.equal(dawnSkips, 1);
  uiRoot.querySelector('.yr-list-skip-dawn').click();
  assert.equal(dawnSkips, 2);
  uiRoot.querySelector('.yr-chip').click(); // close checklist

  // Tick 3 + done -> verified park/balloon fact in .yr-say, That's September. done card with visible Your year action
  year.earnTick(3, '2026-12-04');
  assert.equal(uiRoot.querySelector('.yr-dawn-bar').hidden, true);
  assert.equal(uiRoot.querySelector('.yr-say').hidden, true);
  assert.equal(uiRoot.querySelector('.yr-done-wrap').hidden, false);
  assert.equal(uiRoot.querySelector('.yr-hud').classList.contains('yr-sept-finish'), true);
  assert.equal(uiRoot.querySelector('.yr-done-title').textContent, "That's September.");
  assert.equal(uiRoot.querySelector('.yr-done-body').hidden, false);
  assert.equal(uiRoot.querySelector('.yr-done-body').textContent, BALLOON_FACT);
  assert.equal(uiRoot.querySelector('.yr-done-sept').hidden, true);
  assert.equal(uiRoot.querySelector('.yr-done-year').hidden, false);
  assert.equal(uiRoot.querySelector('.yr-done-year').textContent, 'Your year');
  assert.equal(uiRoot.querySelector('.yr-chip-place').textContent, 'September · done');
  assert.equal(uiRoot.querySelector('.yr-chip-ride').hidden, true);

  // Open Year page via completion card's Your year action -> August done + September done
  uiRoot.querySelector('.yr-done-year').click();
  const doneRows = uiRoot.querySelectorAll('.yr-year-row');
  assert.equal(doneRows[0].dataset.status, 'done');
  assert.equal(doneRows[0].querySelector('.yr-year-text').textContent, 'August: Move-in, done on 2026-12-03');
  assert.equal(doneRows[1].dataset.status, 'done');
  assert.equal(doneRows[1].querySelector('.yr-year-text').textContent, 'September: Up at dawn, done on 2026-12-04');
  assert.equal(uiRoot.querySelector('.yr-year-sept'), null);
  uiRoot.querySelector('.yr-year-card .yr-close-btn').click();
  assert.equal(uiRoot.querySelector('.yr-year-modal').hidden, true);
  assert.equal(uiRoot.querySelector('.yr-done-wrap').hidden, true);
  assert.equal(doc.activeElement, uiRoot.querySelector('.yr-chip'));

  // Reset ("Start over") from September -> back to August cleanly
  uiRoot.querySelector('.yr-chip').click();
  uiRoot.querySelector('.yr-open-year').click();
  uiRoot.querySelector('.yr-reset-btn').click();
  uiRoot.querySelector('.yr-reset-yes').click();
  assert.equal(year.state, null);
  assert.equal(uiRoot.querySelector('.yr-who-modal').hidden, false);
  uiRoot.querySelector('.yr-who-go').click();
  await Promise.resolve();
  assert.equal(uiRoot.querySelector('.yr-month').textContent, 'August');
  assert.equal(uiRoot.querySelector('.yr-tc-kicker').textContent, 'August · 1 of 10');
  assert.equal(uiRoot.querySelector('.yr-tc-title').textContent, 'Move-in');
  assert.equal(uiRoot.querySelector('.yr-hud').classList.contains('yr-sept-chapter'), false);
  assert.equal(uiRoot.querySelector('.yr-hud').classList.contains('yr-sept-finish'), false);

  handle.dispose();
  assert.equal(uiRoot.querySelector('.yr-bell-bar'), null);
  assert.equal(uiRoot.querySelector('.yr-dawn-bar'), null);
  assert.equal(uiRoot.querySelector('.yr-chip-ride'), null);
  assert.equal(uiRoot.querySelector('.yr-done-sept'), null);
  assert.equal(uiRoot.querySelector('.yr-list-sept'), null);
}));

// ---- 4. Unsure college uses ch2.say.advising; Start September from checklist & completion card; fact-only fallback ----
test('Not sure yet uses ch2.say.advising; post-August checklist starts September; fact-only & empty-fact fallbacks stay clean', () => withDOM(async ({ doc }) => {
  // (a) Unsure college with previewText
  {
    const { uiRoot, hud, title, foot } = buildScaffold(doc, { calm: false, compact: false });
    const year = makeFakeYear({ hall: 'argenta', college: 'unsure', ticks: 3, doneDate: null }, true);
    let chAdapter = null;
    const handle = createScreens(foot, {
      year,
      start: () => { title.hidden = true; hud.hidden = false; },
      begin: () => { year.resume(); title.hidden = true; hud.hidden = false; },
      chapter: () => chAdapter,
      september: {
        fact: BALLOON_FACT,
        text: PREVIEW_TEXT,
        start: () => {
          chAdapter = makeSeptAdapter({ building: 'Pennington Student Achievement Center', unsure: true });
          year.startSeptember();
          title.hidden = true;
          hud.hidden = false;
        },
        retryBell: () => {},
        skipDawn: () => {},
      },
    });
    foot.querySelector('.yr-door-year').click();
    year.earnTick(4, '2026-12-03');
    // Keep walking -> open August-done checklist -> Start September
    uiRoot.querySelector('.yr-done-walk').click();
    uiRoot.querySelector('.yr-chip').click();
    assert.equal(uiRoot.querySelector('.yr-list-soon').hidden, true);
    uiRoot.querySelector('.yr-list-sept').click();
    await Promise.resolve();
    assert.equal(uiRoot.querySelector('.yr-chip-place').textContent, 'Advising Center');
    year.earnTick(1);
    assert.equal(uiRoot.querySelector('.yr-say').textContent, PREVIEW_TEXT['ch2.say.advising']);
    year.earnTick(2);
    assert.equal(uiRoot.querySelector('.yr-chip-ride').textContent, 'Get off to finish.');
    handle.dispose();
  }

  // (b) Fact-only (no opts.september.text) and empty-fact fallbacks
  {
    const { uiRoot, hud, title, foot } = buildScaffold(doc, { calm: true, compact: false });
    const year = makeFakeYear({ hall: 'nye', college: 'science', ticks: 3, doneDate: null }, true);
    const handle = createScreens(foot, {
      year,
      start: () => { title.hidden = true; hud.hidden = false; },
      begin: () => { year.resume(); title.hidden = true; hud.hidden = false; },
      chapter: () => null,
      september: {
        fact: '',
        start: () => { year.startSeptember(); title.hidden = true; hud.hidden = false; },
        retryBell: () => {},
        skipDawn: () => {},
      },
    });
    foot.querySelector('.yr-door-year').click();
    year.earnTick(4, '2026-12-03');
    // Start directly from August completion card
    uiRoot.querySelector('.yr-done-sept').click();
    assert.equal(year.state.month, 2);
    assert.equal(uiRoot.querySelector('.yr-tc-title').textContent, 'Up at dawn');
    assert.equal(uiRoot.querySelector('.yr-tc-body').hidden, true);
    uiRoot.querySelector('.yr-say').hidden = true;
    year.earnTick(1);
    year.earnTick(2);
    year.earnTick(3, '2026-12-04');
    assert.equal(uiRoot.querySelector('.yr-say').hidden, true);
    assert.equal(uiRoot.querySelector('.yr-done-title').textContent, "That's September.");
    handle.dispose();
  }
}));

// ---- 5. Calm title screen: August-done Start September, mid-September resume, completed September resume, free walk ----
test('Calm start doors handle August-done Start September, mid-September continue, completed September resume, and free walking', () => withDOM(async ({ doc, win }) => {
  // (a) August-done save on calm start -> Start September via Enter; Door 2 free walks
  {
    const { hud, title, foot, panel, calmPlay } = buildScaffold(doc, { calm: true, compact: true });
    const year = makeFakeYear({ hall: 'nye', college: 'engineering', ticks: 4, doneDate: '2026-12-03' }, true);
    let septStarts = 0;
    let walks = 0;
    const handle = createScreens(foot, {
      year,
      start: () => { walks++; title.hidden = true; hud.hidden = false; },
      begin: () => { throw new Error('August begin() must not run when Start September is active'); },
      chapter: () => makeSeptAdapter(),
      september: {
        fact: BALLOON_FACT,
        text: PREVIEW_TEXT,
        start: () => { septStarts++; year.startSeptember(); title.hidden = true; hud.hidden = false; },
        retryBell: () => {},
        skipDawn: () => {},
      },
    });
    handle.moveDoorsTo(panel, calmPlay);

    const doorYear = panel.querySelector('.yr-door-year');
    const doorWalk = panel.querySelector('.yr-door-walk');
    assert.equal(doorYear.dataset.mode, 'start-september');
    assert.equal(doorYear.querySelector('.yr-door-title').textContent, 'Start September');
    assert.equal(doorYear.querySelector('.yr-door-sub').textContent, 'August · done');

    doorWalk.click();
    assert.equal(walks, 1);
    assert.equal(septStarts, 0);
    assert.equal(hud.querySelector('.yr-hud').hidden, true);

    title.hidden = false;
    hud.hidden = true;
    win.dispatch('keydown', { key: 'Enter', target: doc.body });
    assert.equal(septStarts, 1);
    assert.equal(hud.querySelector('.yr-hud').hidden, false);
    assert.equal(hud.querySelector('.yr-tc-title').textContent, 'Up at dawn');
    handle.dispose();
  }

  // (b) Mid-September save -> Continue: September resumes at saved tick
  {
    const { hud, title, foot, panel, calmPlay } = buildScaffold(doc, { calm: true, compact: true });
    const year = makeFakeYear({ month: 2, hall: 'sierra', college: 'science', ticks: 1, doneDate: null, augustDate: '2026-12-03' }, true);
    let septStarts = 0;
    const handle = createScreens(foot, {
      year,
      start: () => { title.hidden = true; hud.hidden = false; },
      begin: () => { throw new Error('begin() must not run for September save'); },
      chapter: () => makeSeptAdapter({ building: 'Davidson Math and Science Center' }),
      september: {
        fact: BALLOON_FACT,
        text: PREVIEW_TEXT,
        start: () => { septStarts++; year.resume(); title.hidden = true; hud.hidden = false; },
        retryBell: () => {},
        skipDawn: () => {},
      },
    });
    handle.moveDoorsTo(panel, calmPlay);

    const doorYear = panel.querySelector('.yr-door-year');
    assert.equal(doorYear.dataset.mode, 'continue');
    assert.equal(doorYear.querySelector('.yr-door-title').textContent, 'Continue: September');
    doorYear.click();
    assert.equal(septStarts, 1);
    await Promise.resolve();
    assert.equal(hud.querySelector('.yr-hud').hidden, false);
    assert.equal(hud.querySelector('.yr-title-card-wrap').hidden, false);
    assert.equal(hud.querySelector('.yr-chip-mon').textContent, 'Sep · ');
    assert.equal(hud.querySelector('.yr-chip-place').textContent, 'Knowledge Center');
    assert.equal(hud.querySelector('.yr-chip-dist').hidden, true);
    handle.dispose();
  }

  // (c) Completed September save -> resumes September without title/done popup, shows both dates in Year page
  {
    const { uiRoot, hud, title, foot, panel, calmPlay } = buildScaffold(doc, { calm: true, compact: true });
    const year = makeFakeYear({ month: 2, hall: 'sierra', college: 'science', ticks: 3, doneDate: '2026-12-04', augustDate: '2026-12-03' }, true);
    let septStarts = 0;
    const handle = createScreens(foot, {
      year,
      start: () => { title.hidden = true; hud.hidden = false; },
      begin: () => { throw new Error('begin() must not run for completed September save'); },
      chapter: () => makeSeptAdapter({ building: 'Davidson Math and Science Center' }),
      september: {
        fact: BALLOON_FACT,
        text: PREVIEW_TEXT,
        start: () => { septStarts++; year.resume(); title.hidden = true; hud.hidden = false; },
        retryBell: () => {},
        skipDawn: () => {},
      },
    });
    handle.moveDoorsTo(panel, calmPlay);

    const doorYear = panel.querySelector('.yr-door-year');
    assert.equal(doorYear.dataset.mode, 'done');
    assert.equal(doorYear.querySelector('.yr-door-title').textContent, 'September · done');
    assert.equal(doorYear.querySelector('.yr-door-sub').textContent, 'October opens soon.');

    doorYear.click();
    assert.equal(septStarts, 1);
    await Promise.resolve();
    assert.equal(hud.querySelector('.yr-hud').hidden, false);
    assert.equal(hud.querySelector('.yr-title-card-wrap').hidden, true);
    assert.equal(hud.querySelector('.yr-done-wrap').hidden, true);
    assert.equal(hud.querySelector('.yr-chip-place').textContent, 'September · done');
    assert.equal(hud.querySelector('.yr-hud').classList.contains('yr-sept-finish'), false);

    hud.querySelector('.yr-chip').click();
    assert.equal(hud.querySelectorAll('.yr-list-item[data-state="done"]').length, 3);
    assert.equal(hud.querySelector('.yr-list-soon').hidden, false);
    assert.equal(hud.querySelector('.yr-list-soon').textContent, 'October opens soon.');
    hud.querySelector('.yr-open-year').click();
    const rows = uiRoot.querySelectorAll('.yr-year-row');
    assert.equal(rows[0].querySelector('.yr-year-text').textContent, 'August: Move-in, done on 2026-12-03');
    assert.equal(rows[1].querySelector('.yr-year-text').textContent, 'September: Up at dawn, done on 2026-12-04');
    handle.dispose();
  }
}));

// ---- 6. Disabled contract: omitting opts.september leaves August UI pristine ----
test('omitting opts.september creates no September DOM nodes or classes even when @september lines are present', () => withDOM(async ({ doc }) => {
  const { uiRoot, hud, title, foot } = buildScaffold(doc, { calm: true, compact: true });
  const year = makeFakeYear({ hall: 'nye', college: 'engineering', ticks: 4, doneDate: '2026-12-03' }, true);
  const handle = createScreens(foot, {
    year,
    start: () => { title.hidden = true; hud.hidden = false; },
    begin: () => { year.resume(); title.hidden = true; hud.hidden = false; },
    chapter: () => null,
  });

  assert.equal(foot.querySelector('.yr-door-year').dataset.mode, 'done');
  assert.equal(foot.querySelector('.yr-door-year .yr-door-title').textContent, 'August · done');
  assert.equal(foot.querySelector('.yr-door-year .yr-door-sub').textContent, FALLBACK_TEXT['next.soon']);
  assert.equal(uiRoot.querySelector('.yr-sept-on'), null);
  assert.equal(uiRoot.querySelector('.yr-bell-bar'), null);
  assert.equal(uiRoot.querySelector('.yr-dawn-bar'), null);
  assert.equal(uiRoot.querySelector('.yr-done-sept'), null);
  assert.equal(uiRoot.querySelector('.yr-list-sept'), null);
  handle.dispose();
}));

// ---- 7. CSS invariants: opaque backing, 44px targets, focus rings, caption/done/Throw clearance ----
test('september.css enforces opaque backing, 44px targets, focus-visible rings, and HUD clearance', () => {
  const css = fs.readFileSync(SEPT_CSS_PATH, 'utf8');

  assert.match(css, /\.yr-hud\.yr-sept-on\s+\.yr-title-card[\s\S]*?\.yr-say[\s\S]*?\.yr-done-card[\s\S]*?\{\s*background:\s*#0b1727;/);
  assert.match(css, /\.unr-ui\s+\.yr-bell-bar,\s*\.unr-ui\s+\.yr-dawn-bar\s*\{[^}]*background:\s*#0b1727;/);

  for (const sel of [
    /\.unr-ui\s+\.yr-bell-retry,\s*\.unr-ui\s+\.yr-list-retry\s*\{([^}]*)\}/,
    /\.unr-ui\s+\.yr-dawn-btn,\s*\.unr-ui\s+\.yr-list-skip-dawn\s*\{([^}]*)\}/,
    /\.unr-ui\s+\.yr-list-sept\s*\{([^}]*)\}/,
    /\.unr-ui\s+\.yr-year-sept\s*\{([^}]*)\}/,
  ]) {
    const m = css.match(sel);
    assert.ok(m, `missing CSS rule for ${sel}`);
    const hMatch = m[1].match(/min-height:\s*(\d+)px;/);
    const fMatch = m[1].match(/font-size:\s*(\d+)px;/);
    assert.ok(hMatch && Number(hMatch[1]) >= 44, `min-height >= 44px in ${sel}`);
    assert.ok(fMatch && Number(fMatch[1]) >= 16, `font-size >= 16px in ${sel}`);
  }

  for (const cls of ['yr-bell-retry', 'yr-dawn-btn', 'yr-list-retry', 'yr-list-skip-dawn', 'yr-list-sept', 'yr-done-sept', 'yr-year-sept']) {
    assert.match(css, new RegExp(`\\.${cls}:focus-visible`), `focus-visible missing for .${cls}`);
  }

  // Competing caption clearance and portrait phone Throw clearance during the route.
  assert.match(css, /\.yr-hud\.yr-sept-on:not\(\[hidden\]\)\s+\.yr-say:not\(\[hidden\]\)\)\s+\.xp-pop/);
  assert.match(css, /\.yr-hud\.yr-sept-on:not\(\[hidden\]\)\s+\.yr-title-card-wrap:not\(\[hidden\]\)\)\s+\.help-hint/);
  assert.match(css, /\.ui-hud:has\(\.snow-throw-btn\):not\(:has\(\.tool-broom\)\)\s+\.yr-hud\.yr-sept-on\s+\.yr-hud-anchor\s*\{[^}]*bottom:\s*calc\(var\(--sab\)\s*\+\s*266px\);/);
});

test('September CSS wraps chip labels, insets the hint, hides the minimap in Your year, and docks the finish panels', () => {
  const css = fs.readFileSync(SEPT_CSS_PATH, 'utf8');
  assert.match(css, /\.yr-hud\.yr-sept-chapter \.yr-chip-place\s*\{[^}]*white-space:\s*normal;/);
  assert.match(css, /\.yr-hud\.yr-sept-chapter \.yr-chip-hint\s*\{[^}]*align-self:\s*center;/);
  assert.match(css, /\.ui-hud:has\(> \.yr-year-modal\.yr-sept-on:not\(\[hidden\]\)\) \.minimap\s*\{[^}]*visibility:\s*hidden;/);
  assert.match(css, /\.yr-hud\.yr-sept-finish\s*\{[^}]*align-content:\s*end;/);
  assert.match(css, /\.yr-sept-finish :is\(\.yr-say, \.yr-done-wrap\)\s*\{[^}]*position:\s*static;/);
  assert.match(css, /\.compact \.ui-hud:has\(\.yr-hud\.yr-sept-finish:not\(\[hidden\]\) \.yr-done-wrap:not\(\[hidden\]\)\)\s*:is\(\.joy-zone, \.touch-btns, \.snow-throw-wrap, \.chat, \.minimap, \.calm-place\)\s*\{[^}]*visibility:\s*hidden;/);
});

test('stripping // @september lines from preexisting runtime screen files removes all September refs', () => {
  const preexisting = [
    'src/year/screens/index.js',
    'src/year/screens/screens.js',
    'src/year/screens/text.js',
    'src/year/screens/screens.css',
  ];
  const repoRoot = path.resolve(SCREENS_DIR, '../../..');

  for (const rel of preexisting) {
    const abs = path.join(repoRoot, rel);
    const src = fs.readFileSync(abs, 'utf8');

    for (const line of src.split(/\r?\n/)) {
      if (line.includes('@september')) {
        assert.match(line, /\/\/ @september$/, `malformed @september marker in ${rel}: ${line}`);
      }
    }

    const stripped = src.replace(/^.*\/\/ @september\r?\n/gm, '');
    assert.equal(/@september|september\.(?:js|css)|september-text|createSeptember|opts\.september/i.test(stripped), false, `stripped ${rel} still references September hook or module`);

  }
});
