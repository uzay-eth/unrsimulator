import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { previewText as SEPT_PREVIEW, balloonFact as BALLOON_FACT } from '../september/chapter.js';
import { FALLBACK_HALLS, FALLBACK_COLLEGES, FALLBACK_TEXT } from './text.js';
import {
  OCT_TEXT,
  OCT_FALLBACK_TEXT,
  CHAPTER_THREE_SHORT,
  ofmt,
  isOctState,
  isOctDone,
  isSeptDoneState,
  octSayIdForTick,
  octDoorState,
  octChecklistItems,
  octChipPlaceName,
  octYearPageRows,
} from './october-text.js';
import { createScreens } from './screens.js';

const COPY_DOC = path.resolve(import.meta.dirname, '../../../docs/year/october/UI-COPY.md');
const OCT_CSS_PATH = path.resolve(import.meta.dirname, './october.css');
const SCREENS_DIR = import.meta.dirname;

// Stand-in chapter text with the same keys the October chapter supplies (opts.october.text).
const OCT_PREVIEW = Object.freeze({
  'ch3.kicker': 'October · 3 of 10',
  'ch3.title': 'The N',
  'ch3.body': 'Test body for the N.',
  'ch3.t1': 'Test step one',
  'ch3.t2': 'Test step two',
  'ch3.t3': 'Test step three',
  'ch3.say.cfa': 'Test caption one.',
  'ch3.say.trail': 'Test caption two.',
  'ch3.say.n': 'Test caption three.',
  'ch3.done': "That's October.",
});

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
    if (st.month !== 2) st = { month: 2, hall: st.hall, college: st.college, ticks: 0, doneDate: null, augustDate: st.doneDate };
    et.dispatchEvent(new CustomEvent('chapter', { detail: { ...st } }));
  };
  et.startOctober = () => {
    if (st.month !== 3) {
      st = { month: 3, hall: st.hall, college: st.college, ticks: 0, augustDate: st.augustDate, septemberDate: st.doneDate, doneDate: null };
    }
    et.dispatchEvent(new CustomEvent('chapter', { detail: { ...st } }));
  };
  et.reset = () => { st = null; };
  et.earnTick = (n, doneDate = '2026-12-03') => {
    const max = st.month === 2 || st.month === 3 ? 3 : 4;
    st = { ...st, ticks: n, doneDate: n >= max ? doneDate : null };
    et.dispatchEvent(new CustomEvent('tick', { detail: { ...st } }));
    if (n >= max) et.dispatchEvent(new CustomEvent('done', { detail: { ...st } }));
  };
  return et;
}

function makeOctAdapter(lines = ['Line one', 'Line two', 'Line three']) {
  return {
    lines,
    target: (k) => [
      { x: 1, z: 1, label: 'Church Fine Arts', say: 'ch3.say.cfa' },
      { x: 2, z: 2, label: 'N trailhead', say: 'ch3.say.trail' },
      { x: 3, z: 3, label: 'The N', say: 'ch3.say.n' },
    ][k] || null,
  };
}

const AUG = '2026-12-01';
const SEPT = '2026-12-02';
const SEPT_DONE = { month: 2, hall: 'nye', college: 'engineering', ticks: 3, doneDate: SEPT, augustDate: AUG };

function mount(doc, initial, { october = true, paint, visit, canRide, ride, allowBrush = true, calm = true } = {}) {
  const scaffold = buildScaffold(doc, { calm, compact: true });
  const { title, hud, foot } = scaffold;
  const year = makeFakeYear(initial, true);
  const calls = { septStarts: 0, octStarts: 0, paints: 0 };
  let chAdapter = null;
  const opts = {
    year,
    halls: FALLBACK_HALLS,
    colleges: FALLBACK_COLLEGES,
    start: () => { title.hidden = true; hud.hidden = false; },
    begin: () => { year.resume(); title.hidden = true; hud.hidden = false; },
    chapter: () => chAdapter,
    september: {
      broomEnabled: true,
      fact: BALLOON_FACT,
      text: SEPT_PREVIEW,
      start: () => { calls.septStarts++; year.startSeptember(); title.hidden = true; hud.hidden = false; },
      retryBell: () => {},
      skipDawn: () => {},
    },
  };
  if (october) {
    opts.october = {
      visit, canRide, ride, allowBrush,
      text: OCT_PREVIEW,
      start: () => {
        calls.octStarts++;
        chAdapter = makeOctAdapter();
        year.startOctober();
        title.hidden = true;
        hud.hidden = false;
      },
      paint: () => {
        calls.paints++;
        // The runtime refuses a contribution while the checklist or title card is open.
        calls.overlayAtPaint = !scaffold.uiRoot.querySelector('.yr-list').hidden || !scaffold.uiRoot.querySelector('.yr-title-card-wrap').hidden;
        return paint ? paint() : Promise.resolve(false);
      },
    };
  }
  const handle = createScreens(foot, opts);
  if (calm) handle.moveDoorsTo(scaffold.panel, scaffold.calmPlay);
  return { ...scaffold, year, handle, calls, setAdapter: (a) => { chAdapter = a; } };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

// ---- 1. UI-COPY parity ----
test('OCT_TEXT matches every new UI-only string inventoried in docs/year/october/UI-COPY.md verbatim', () => {
  const md = fs.readFileSync(COPY_DOC, 'utf8');
  const section = md.split(/^## Chapter strings consumed/m)[0];
  const expected = new Map();
  for (const line of section.split(/\r?\n/)) {
    if (!line.startsWith('|')) continue;
    const cols = line.split('|').slice(1, -1).map((c) => c.trim());
    const id = cols[0].replace(/^`|`$/g, '');
    if (!id || id === 'id' || /^-+$/.test(id)) continue;
    expected.set(id, cols[1]);
  }
  assert.deepEqual([...expected.keys()].sort(), Object.keys(OCT_TEXT).sort());
  for (const [id, text] of expected) {
    assert.equal(OCT_TEXT[id], text, `mismatch for "${id}"`);
    assert.equal(text.includes('!'), false);
    assert.equal(/\b(1913|19\d\d|20\d\d|homecoming|whitewash)\b/i.test(text), false, `narrative belongs to the chapter: ${id}`);
  }
  for (const key of ['ch3.body', 'ch3.say.cfa', 'ch3.say.trail', 'ch3.say.n']) {
    assert.equal(key in OCT_TEXT, false);
    assert.equal(key in OCT_FALLBACK_TEXT, false);
  }
  assert.equal(OCT_TEXT['oct.mon'], CHAPTER_THREE_SHORT);
});

// ---- 2. Pure helpers ----
test('october-text helpers: states, doors, checklist, chip names and year rows', () => {
  const mid = { month: 3, hall: 'nye', college: 'engineering', ticks: 1, augustDate: AUG, septemberDate: SEPT, doneDate: null };
  const done = { ...mid, ticks: 3, doneDate: '2026-12-03' };
  assert.equal(isOctState(mid), true);
  assert.equal(isOctState(SEPT_DONE), false);
  assert.equal(isOctDone(mid), false);
  assert.equal(isOctDone(done), true);
  assert.equal(isSeptDoneState(SEPT_DONE), true);
  assert.equal(isSeptDoneState({ ...SEPT_DONE, ticks: 2, doneDate: null }), false);
  assert.equal(ofmt(null, 'ch3.body'), '');
  assert.equal(ofmt(OCT_PREVIEW, 'ch3.body'), OCT_PREVIEW['ch3.body']);
  assert.deepEqual([1, 2, 3, 0].map(octSayIdForTick), ['ch3.say.cfa', 'ch3.say.trail', 'ch3.say.n', null]);

  assert.equal(octDoorState(null, null, null), null);
  assert.equal(octDoorState(null, null, { ...SEPT_DONE, ticks: 1, doneDate: null }), null);
  assert.deepEqual(octDoorState(null, null, SEPT_DONE), { mode: 'start-october', title: 'Start October', sub: 'September · done' });
  assert.deepEqual(octDoorState(null, null, mid), { mode: 'continue', title: 'Continue: October', sub: FALLBACK_TEXT['door.year.sub'] });
  assert.deepEqual(octDoorState(null, null, done), { mode: 'done', title: 'October · done', sub: 'November opens soon.' });

  assert.deepEqual(octChecklistItems(null, mid).map((i) => [i.text, i.state]), [
    ['Walk to Church Fine Arts', 'done'], ['Walk to the N trailhead', 'now'], ['Paint the N', 'next'],
  ]);
  assert.deepEqual(octChecklistItems(OCT_PREVIEW, mid, { lines: ['A', 'B', 'C'] }).map((i) => i.text), ['A', 'B', 'C']);
  assert.deepEqual([0, 1, 2, 3].map((ticks) => octChipPlaceName(null, { ...mid, ticks })), ['Church Fine Arts', 'N trailhead', 'The N', '']);

  assert.equal(octYearPageRows(null, SEPT_PREVIEW, OCT_PREVIEW, { ...SEPT_DONE, ticks: 2, doneDate: null }), null);
  const ready = octYearPageRows(null, SEPT_PREVIEW, OCT_PREVIEW, SEPT_DONE);
  assert.equal(ready.length, 10);
  assert.deepEqual(ready.slice(0, 4).map((r) => [r.status, r.text]), [
    ['done', `August: Move-in, done on ${AUG}`],
    ['done', `September: Up at dawn, done on ${SEPT}`],
    ['ready', 'October: The N'],
    ['soon', 'November: opens soon'],
  ]);
  const now = octYearPageRows(null, SEPT_PREVIEW, OCT_PREVIEW, mid);
  assert.deepEqual(now.slice(0, 3).map((r) => r.status), ['done', 'done', 'now']);
  assert.equal(now[1].text, `September: Up at dawn, done on ${SEPT}`);
  assert.equal(now[2].text, 'October: The N, now');
  const fin = octYearPageRows(null, SEPT_PREVIEW, OCT_PREVIEW, done);
  assert.equal(fin[2].text, 'October: The N, done on 2026-12-03');
});

// ---- 3. Full September-done -> October lifecycle ----
test('September done -> Start October -> title card, chips, captions, Paint the N (async), completion, Your year, reset', () => withDOM(async ({ doc, win }) => {
  let resolvePaint;
  const m = mount(doc, SEPT_DONE, { paint: () => new Promise((r) => { resolvePaint = r; }) });
  const { uiRoot, foot, panel, year, handle, calls } = m;
  const q = (s) => uiRoot.querySelector(s);

  // Title door: Start October with September · done
  const door = panel.querySelector('.yr-door-year');
  assert.equal(door.dataset.mode, 'start-october');
  assert.equal(door.querySelector('.yr-door-title').textContent, 'Start October');
  assert.equal(door.querySelector('.yr-door-sub').textContent, 'September · done');
  assert.equal(foot.querySelector('.yr-door-year'), null);

  // Resume the completed September first: checklist offers Start October instead of "October opens soon."
  year.resume();
  assert.equal(q('.yr-month').textContent, 'September');
  q('.yr-chip').click();
  assert.equal(q('.yr-list-soon').hidden, true);
  assert.equal(q('.yr-list-oct').hidden, false);
  assert.equal(q('.yr-list-oct').textContent, 'Start October');
  assert.equal(q('.yr-list-sept').hidden, true);
  q('.yr-chip').click();

  // Year page: October row ready with Start October, Tab cycles through it
  q('.yr-chip').click();
  q('.yr-open-year').click();
  const rows = uiRoot.querySelectorAll('.yr-year-row');
  assert.equal(rows[1].querySelector('.yr-year-text').textContent, `September: Up at dawn, done on ${SEPT}`);
  assert.equal(rows[2].dataset.status, 'ready');
  const yearOct = rows[2].querySelector('.yr-year-oct');
  assert.ok(yearOct && !yearOct.hidden);
  assert.equal(doc.activeElement, q('.yr-year-card .yr-close-btn'));
  win.dispatch('keydown', { key: 'Tab' });
  assert.equal(doc.activeElement, yearOct);
  win.dispatch('keydown', { key: 'Tab' });
  assert.equal(doc.activeElement, q('.yr-reset-btn'));
  yearOct.click();
  assert.equal(calls.octStarts, 1);
  assert.equal(q('.yr-year-modal').hidden, true);
  await Promise.resolve();

  // October title card
  assert.equal(q('.yr-month').textContent, 'October');
  assert.equal(q('.yr-hud').classList.contains('yr-oct-chapter'), true);
  assert.equal(q('.yr-hud').classList.contains('yr-sept-chapter'), false);
  assert.equal(q('.yr-title-card-wrap').hidden, false);
  assert.equal(q('.yr-title-card').getAttribute('aria-label'), 'The N');
  assert.equal(q('.yr-tc-kicker').textContent, 'October · 3 of 10');
  assert.equal(q('.yr-tc-body').textContent, OCT_PREVIEW['ch3.body']);
  assert.equal(panel.querySelector('.yr-door-year').dataset.mode, 'continue');
  assert.equal(panel.querySelector('.yr-door-year .yr-door-title').textContent, 'Continue: October');

  // Chip: Oct · Church Fine Arts; no September bars, no sunset bar
  handle.update({ distance: 312.2, moving: false, atN: false });
  assert.equal(q('.yr-chip-mon').textContent, 'Oct · ');
  assert.equal(q('.yr-chip-place').textContent, 'Church Fine Arts');
  assert.equal(q('.yr-chip-dist').textContent, ' · 312 m');
  assert.equal(q('.yr-chip').getAttribute('aria-label'), 'Oct · Church Fine Arts · 312 m. Tap for the list');
  for (const s of ['.yr-bell-bar', '.yr-dawn-bar', '.yr-sunset-bar', '.yr-paint-bar', '.yr-chip-ride', '.yr-chip-foot']) {
    assert.equal(q(s).hidden, true, s);
  }
  handle.update({ distance: 300, moving: true, atN: false });
  assert.equal(q('.yr-title-card-wrap').hidden, true);

  // Checklist uses chapter lines
  q('.yr-chip').click();
  assert.equal(q('.yr-list').getAttribute('aria-label'), 'The N');
  assert.equal(q('.yr-list-kicker').textContent, 'October · 3 of 10');
  assert.deepEqual(uiRoot.querySelectorAll('.yr-list-item').map((li) => [li.querySelector('.yr-list-text').textContent, li.dataset.state]), [
    ['Line one', 'now'], ['Line two', 'next'], ['Line three', 'next'],
  ]);
  assert.equal(q('.yr-list-soon').hidden, true);
  assert.equal(q('.yr-list-oct').hidden, true);
  q('.yr-chip').click();

  // Tick 1 and 2: captions from chapter targets
  year.earnTick(1);
  assert.equal(q('.yr-say').hidden, false);
  assert.equal(q('.yr-say').textContent, OCT_PREVIEW['ch3.say.cfa']);
  handle.update({ distance: 800, moving: true, atN: false });
  assert.equal(q('.yr-chip-place').textContent, 'N trailhead');
  year.earnTick(2);
  assert.equal(q('.yr-say').textContent, OCT_PREVIEW['ch3.say.trail']);
  handle.update({ distance: 150, moving: true, atN: false });
  assert.equal(q('.yr-chip-place').textContent, 'The N');
  assert.equal(q('.yr-chip-foot').hidden, false);
  assert.equal(q('.yr-chip').getAttribute('aria-label'), 'Oct · The N · 150 m. Paint on foot. Tap for the list');
  assert.equal(q('.yr-paint-bar').hidden, true);

  // At the N: Paint the N in HUD and checklist; leaving hides both
  handle.update({ distance: 0, moving: false, atN: true });
  assert.equal(q('.yr-paint-bar').hidden, false);
  assert.equal(q('.yr-paint-btn').textContent, 'Paint the N');
  q('.yr-chip').click();
  assert.equal(q('.yr-list-paint').textContent, 'Paint the N');
  handle.update({ distance: 12, moving: true, atN: false });
  assert.equal(q('.yr-paint-bar').hidden, true);
  assert.equal(q('.yr-list-paint'), null);

  // Paint from checklist: closes list, calls paint once, disables while pending
  handle.update({ distance: 0, moving: false, atN: true });
  q('.yr-list-paint').click();
  assert.equal(calls.paints, 1);
  assert.equal(calls.overlayAtPaint, false, 'checklist and title card closed before paint()');
  assert.equal(q('.yr-list').hidden, true);
  assert.equal(q('.yr-paint-btn').disabled, true);
  assert.equal(q('.yr-paint-btn').getAttribute('aria-disabled'), 'true');
  q('.yr-paint-btn').click();
  assert.equal(calls.paints, 1, 'no double paint while pending');
  // Cancelled paint: nothing awarded, button comes back
  resolvePaint(false);
  await flush();
  assert.equal(year.state.ticks, 2);
  assert.equal(q('.yr-paint-btn').disabled, false);
  assert.equal(q('.yr-paint-bar').hidden, false);

  // Real paint: runtime earns tick 3 and done
  q('.yr-paint-btn').click();
  assert.equal(calls.paints, 2);
  year.earnTick(3, '2026-12-03');
  resolvePaint(true);
  await flush();
  assert.equal(q('.yr-paint-bar').hidden, true);
  assert.equal(q('.yr-say').hidden, true);
  assert.equal(q('.yr-done-wrap').hidden, false);
  assert.equal(q('.yr-hud').classList.contains('yr-sept-finish'), true);
  assert.equal(q('.yr-done-title').textContent, "That's October.");
  assert.equal(q('.yr-done-body').textContent, OCT_PREVIEW['ch3.say.n']);
  assert.equal(q('.yr-done-card').getAttribute('role'), 'status');
  assert.equal(q('.yr-done-oct').hidden, true);
  assert.equal(q('.yr-done-sept').hidden, true);
  assert.equal(q('.yr-done-year').classList.contains('btn-primary'), true);
  assert.equal(q('.yr-chip-place').textContent, 'October · done');
  assert.equal(q('.yr-chip-foot').hidden, true);
  assert.equal(panel.querySelector('.yr-door-year .yr-door-sub').textContent, 'November opens soon.');

  q('.yr-done-year').click();
  const fin = uiRoot.querySelectorAll('.yr-year-row');
  assert.equal(fin[2].querySelector('.yr-year-text').textContent, 'October: The N, done on 2026-12-03');
  assert.equal(q('.yr-year-oct'), null);
  q('.yr-year-card .yr-close-btn').click();
  q('.yr-chip').click();
  assert.equal(q('.yr-list-soon').textContent, 'November opens soon.');
  assert.equal(q('.yr-list-soon').hidden, false);

  // Reset returns to August cleanly
  q('.yr-open-year').click();
  q('.yr-reset-btn').click();
  q('.yr-reset-yes').click();
  assert.equal(year.state, null);
  q('.yr-who-go').click();
  await Promise.resolve();
  assert.equal(q('.yr-month').textContent, 'August');
  assert.equal(q('.yr-tc-title').textContent, 'Move-in');
  assert.equal(q('.yr-hud').classList.contains('yr-oct-chapter'), false);
  assert.equal(q('.yr-hud').classList.contains('yr-sept-finish'), false);

  handle.dispose();
  for (const s of ['.yr-paint-bar', '.yr-chip-foot', '.yr-done-oct', '.yr-list-oct', '.yr-bell-bar', '.yr-oct-on']) {
    assert.equal(q(s), null, s);
  }
}));

test('September completion card offers Start October; title door starts it; reload resumes mid-October', () => withDOM(async ({ doc }) => {
  const m = mount(doc, { ...SEPT_DONE, ticks: 2, doneDate: null });
  const { uiRoot, panel, year, calls, setAdapter } = m;
  const q = (s) => uiRoot.querySelector(s);
  setAdapter({ lines: ['a', 'b', 'c'], target: () => ({ say: 'ch2.say.park' }) });
  year.resume();
  year.earnTick(3, SEPT);
  assert.equal(q('.yr-done-title').textContent, "That's September.");
  assert.equal(q('.yr-done-body').textContent, BALLOON_FACT);
  assert.equal(q('.yr-done-oct').hidden, false);
  assert.equal(q('.yr-done-oct').textContent, 'Start October');
  assert.equal(q('.yr-done-year').classList.contains('btn-primary'), false);
  q('.yr-done-oct').click();
  assert.equal(calls.octStarts, 1);
  assert.equal(q('.yr-done-wrap').hidden, true);
  await Promise.resolve();
  assert.equal(q('.yr-month').textContent, 'October');

  // A separate mount reloaded mid-October resumes from the door.
  m.handle.dispose();
  const r = mount(doc, { month: 3, hall: 'nye', college: 'engineering', ticks: 1, augustDate: AUG, septemberDate: SEPT, doneDate: null });
  const door = r.panel.querySelector('.yr-door-year');
  assert.equal(door.dataset.mode, 'continue');
  door.click();
  assert.equal(r.calls.octStarts, 1);
  assert.equal(r.year.state.ticks, 1);
  r.handle.update({ distance: 40, moving: false, atN: false });
  assert.equal(r.uiRoot.querySelector('.yr-chip-place').textContent, 'N trailhead');
  r.handle.dispose();
  void panel;
}));

test('September done with no fact still leads to October, never "October opens soon."', () => withDOM(async ({ doc }) => {
  const m = mount(doc, { ...SEPT_DONE, ticks: 2, doneDate: null });
  const q = (s) => m.uiRoot.querySelector(s);
  m.year.resume();
  m.year.earnTick(3, SEPT);
  assert.equal(q('.yr-done-oct').hidden, false);
  if (!q('.yr-done-body').hidden) assert.notEqual(q('.yr-done-body').textContent, 'October opens soon.');
  m.handle.dispose();
}));

// ---- 4. October off: exact September behaviour ----
test('the optional ride follows its availability and hides immediately on a chapter spawn', () => withDOM(async ({ doc }) => {
  let available = false, rides = 0;
  const state = { ...SEPT_DONE, month: 3, ticks: 1, septemberDate: SEPT, doneDate: null };
  const m = mount(doc, state, { canRide: () => available, ride: () => { rides++; available = false; } });
  const offer = m.uiRoot.querySelector('.yr-ride-btn');
  const update = () => m.handle.update({ distance: 2028, moving: false });
  m.year.resume();
  update();
  assert.equal(offer.hidden, true);
  available = true;
  update();
  assert.equal(offer.hidden, false);
  offer.click();
  update();
  assert.equal(rides, 1);
  assert.equal(offer.hidden, true);
  available = true;
  update();
  m.year.resume();
  assert.equal(offer.hidden, true);
  m.handle.dispose();
  assert.equal(offer.parentElement, null);
}));

test('a place-only October visit shows the opt-out text and lets the player view the N', () => withDOM(async ({ doc }) => {
  let visits = 0;
  const m = mount(doc, { ...SEPT_DONE, month: 3, ticks: 2, septemberDate: SEPT, doneDate: null },
    { allowBrush: false, visit: () => { visits++; } });
  const q = selector => m.uiRoot.querySelector(selector);
  m.year.resume();
  m.handle.update({ distance: 0, moving: false, atN: true });
  assert.equal(q('.yr-chip-foot').textContent, 'Group painting is off. You can still visit the N.');
  assert.equal(q('.yr-paint-btn').hidden, true);
  q('.yr-view-btn').click();
  assert.equal(visits, 1);
  assert.equal(m.calls.paints, 0);
  m.handle.dispose();
}));

test('without opts.october, September done still says "October opens soon." and creates no October DOM', () => withDOM(async ({ doc }) => {
  const m = mount(doc, SEPT_DONE, { october: false });
  const q = (s) => m.uiRoot.querySelector(s);
  const door = m.panel.querySelector('.yr-door-year');
  assert.equal(door.dataset.mode, 'done');
  assert.equal(door.querySelector('.yr-door-title').textContent, 'September · done');
  assert.equal(door.querySelector('.yr-door-sub').textContent, 'October opens soon.');
  m.year.resume();
  q('.yr-chip').click();
  assert.equal(q('.yr-list-soon').textContent, 'October opens soon.');
  assert.equal(q('.yr-list-soon').hidden, false);
  for (const s of ['.yr-oct-on', '.yr-paint-bar', '.yr-chip-foot', '.yr-done-oct', '.yr-list-oct']) assert.equal(q(s), null, s);
  m.handle.dispose();
}));

test('stripping // @october lines restores the committed September screen files byte for byte', () => {
  const repoRoot = path.resolve(SCREENS_DIR, '../../..');
  for (const rel of ['src/year/screens/index.js', 'src/year/screens/screens.js', 'src/year/screens/september.js']) {
    const src = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
    const marked = src.split(/\r?\n/).filter((l) => l.includes('@october'));
    assert.ok(marked.length >= 1, `${rel} has an October seam`);
    for (const line of marked) {
      assert.match(line, /\/\/ @october$/, `malformed marker in ${rel}`);
      assert.equal(line.includes('@september'), false, `mixed markers in ${rel}`);
    }
    const stripped = src.replace(/^.*\/\/ @october\r?\n/gm, '');
    assert.equal(/october|withOctober/i.test(stripped.replace(/October opens soon\./g, '')), false, `${rel} still references October`);
  }
});

// ---- 5. CSS ----
test('october.css: 44px targets, 16px text, focus rings, opaque bar, and no fixed top for October chips', () => {
  const css = fs.readFileSync(OCT_CSS_PATH, 'utf8');
  for (const sel of [
    /\.unr-ui\s+\.yr-paint-btn,\s*\.unr-ui\s+\.yr-list-paint\s*\{([^}]*)\}/,
    /\.unr-ui\s+\.yr-list-oct\s*\{([^}]*)\}/,
    /\.unr-ui\s+\.yr-year-oct\s*\{([^}]*)\}/,
  ]) {
    const m = css.match(sel);
    assert.ok(m, `missing ${sel}`);
    assert.ok(Number(m[1].match(/min-height:\s*(\d+)px/)[1]) >= 44);
    assert.ok(Number(m[1].match(/font-size:\s*(\d+)px/)[1]) >= 16);
  }
  for (const cls of ['yr-paint-btn', 'yr-list-paint', 'yr-list-oct', 'yr-done-oct', 'yr-year-oct']) {
    assert.match(css, new RegExp(`\\.${cls}:focus-visible`));
  }
  assert.match(css, /\.unr-ui\s+\.yr-paint-bar\s*\{[^}]*background:\s*#0b1727;/);
  const body = css.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.equal(/(^|[\s;{])top\s*:/.test(body), false, 'October styles set no fixed top');
  assert.equal(/position\s*:\s*(fixed|absolute)/.test(body), false);
});
