// Quest text at a stop waits for Next. Closing or walking away keeps the page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { questTextSteps, stepQuestText, formatCompletion, createCompleteCard } from './guide/nevadafit.js';

function makeFakeDom() {
  const winListeners = new Map();
  const makeNode = (tag) => {
    const classes = new Set();
    const attrs = new Map();
    const listeners = new Map();
    const node = {
      tagName: String(tag || 'div').toUpperCase(),
      className: '',
      textContent: '',
      hidden: false,
      type: '',
      children: [],
      offsetWidth: 0,
      classList: {
        add(c) { classes.add(c); },
        remove(c) { classes.delete(c); },
        contains(c) { return classes.has(c); },
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      append(...kids) {
        for (const k of kids) if (k != null) this.children.push(typeof k === 'string' ? { textContent: k, children: [] } : k);
      },
      addEventListener(ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
      },
      dispatch(ev, payload = {}) {
        const e = { preventDefault() {}, stopPropagation() {}, ...payload };
        for (const fn of listeners.get(ev) || []) fn(e);
      },
      click() { this.dispatch('click'); },
      focus() { node._focused = true; },
      remove() { node._removed = true; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children || []) {
            if (sel === '.mmo-win .mmo-x' && String(n.className || '').includes('mmo-win') && String(c.className || '').includes('mmo-x')) {
              out.push(c);
            }
            walk(c);
          }
        };
        walk(this);
        return out;
      },
    };
    return node;
  };
  const origDoc = globalThis.document;
  const origWin = globalThis.window;
  globalThis.document = {
    createElement: (tag) => makeNode(tag),
    createTextNode: (t) => ({ textContent: String(t), children: [] }),
    querySelector: () => null,
  };
  globalThis.window = {
    addEventListener(ev, fn) {
      if (!winListeners.has(ev)) winListeners.set(ev, []);
      winListeners.get(ev).push(fn);
    },
    removeEventListener(ev, fn) {
      const list = winListeners.get(ev);
      if (!list) return;
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    },
  };
  return {
    makeNode,
    restore() {
      if (origDoc === undefined) delete globalThis.document;
      else globalThis.document = origDoc;
      if (origWin === undefined) delete globalThis.window;
      else globalThis.window = origWin;
    },
  };
}

test('a completion is two pages when it has a fact and a next step, and neither page is on a timer', () => {
  const ann = formatCompletion(
    { title: 'Advising Center', fact: 'The Advising Center is in here, for when you start choosing.', xp: 40 },
    { title: 'August: Move-in', action: 'Go to Pennington Student Center' },
    { paid: true, xp: 40 },
  );
  const steps = questTextSteps(ann);
  assert.equal(steps.length, 2);
  assert.match(steps[0].body, /Advising Center/);
  assert.match(steps[1].body, /Next:/);
  let state = stepQuestText(0, steps.length, 'next');
  assert.deepEqual(state, { step: 1, done: false, open: true });
  state = stepQuestText(state.step, steps.length, 'away');
  assert.deepEqual(state, { step: 1, done: false, open: false }, 'walking away keeps the page');
  state = stepQuestText(state.step, steps.length, 'close');
  assert.equal(state.step, 1);
  assert.equal(state.done, false);
  state = stepQuestText(1, steps.length, 'next');
  assert.equal(state.done, true, 'only the last Next finishes the note');
});

test('reopening a walked-away completion card via Read stays open on subsequent away ticks and closes open MMO windows', () => {
  const dom = makeFakeDom();
  try {
    const layer = dom.makeNode('div');
    let doneCount = 0;
    let hideCount = 0;
    const card = createCompleteCard(layer, {
      onDone: () => { doneCount++; },
      onHide: () => { hideCount++; },
    });
    const el = layer.children.find((c) => c.className === 'mmo-qdone');
    const nextBtn = el.children[3].children[1];
    const closeBtn = el.children[0].children[2];

    const ann = formatCompletion(
      { title: 'NevadaFIT', fact: 'The bronze John Mackay statue faces the Quad.', xp: 60 },
      { title: 'First Building', action: 'Go to Morrill Hall' },
      { paid: true, xp: 60 },
    );

    // 1. Initial arrival opens the card; walking >12 m away hides it and keeps page 0
    card.show(ann);
    assert.equal(card.isOpen, true);
    assert.equal(el.hidden, false);
    card.away();
    assert.equal(card.isOpen, false);
    assert.equal(el.hidden, true);
    assert.equal(hideCount, 1);

    // 2. Clicking "Read" while still >12 m away reopens the card, and subsequent away() ticks MUST NOT slam it shut
    card.show(ann);
    assert.equal(card.isOpen, true);
    assert.equal(el.hidden, false);
    card.away();
    card.away();
    assert.equal(card.isOpen, true, 'reopened card must not be slammed shut by stale walk-away ticks');
    assert.equal(el.hidden, false);
    assert.equal(hideCount, 1);

    // 3. Reopening via Read while an MMO window is open closes the window so the card is visible on desktop
    closeBtn.click();
    assert.equal(card.isOpen, false);
    assert.equal(hideCount, 2);
    const win = dom.makeNode('section');
    win.className = 'mmo-win';
    const winClose = dom.makeNode('button');
    winClose.className = 'mmo-x';
    let winClosed = 0;
    winClose.addEventListener('click', () => { winClosed++; });
    win.append(winClose);
    layer.append(win);

    card.show(ann);
    assert.equal(card.isOpen, true);
    assert.equal(el.hidden, false);
    assert.equal(winClosed, 1, 'reopening via Read closes open MMO windows so the card is visible');

    // 4. Closing explicitly via × mid-read keeps the page, and reopening via Read resumes pinned on the same page
    nextBtn.click(); // page 0 -> page 1
    assert.equal(card.step, 1);
    assert.equal(card.isOpen, true);
    closeBtn.click();
    assert.equal(card.isOpen, false);
    assert.equal(hideCount, 3);
    card.show(ann);
    assert.equal(card.isOpen, true);
    assert.equal(card.step, 1, 'reopening after × resumes on the same page');
    card.away();
    assert.equal(card.isOpen, true, 'card remains open on away ticks after second Read reopen');

    // 5. Finishing the final page calls onDone once and resets state so a future arrival can walk-away again
    nextBtn.click();
    assert.equal(doneCount, 1);
    assert.equal(card.isOpen, false);
    assert.equal(el.hidden, true);

    card.show(ann);
    assert.equal(card.isOpen, true);
    assert.equal(card.step, 0, 'fresh show after completion restarts at page 0');
    card.away();
    assert.equal(card.isOpen, false, 'fresh arrival is unpinned and hides on walk-away until Read is clicked');

    card.dispose();
  } finally {
    dom.restore();
  }
});

test('guide-quest.css hides the tracker Read button and department proximity banner while the completion card is visible', () => {
  const css = readFileSync(new URL('./guide/guide-quest.css', import.meta.url), 'utf8');
  assert.match(css, /:has\(\.mmo-qdone:not\(\[hidden\]\)\)\s+\.mmo-tracker/);
  assert.match(css, /\.mmo-qdone:not\(\[hidden\]\)\)\s+\.yr-bldg-bar/);
});
