// Quest completion card: Next advances pages; closing (×) or walking away (>12 m) finishes and hands off cleanly
// to the next quest so the quest chain never stalls behind a bare "Read" tracker button.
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
      querySelectorAll() { return []; },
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

test('a completion has two pages when it has a fact and next step; Next pages through, and close/away both advance cleanly', () => {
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
  assert.deepEqual(state, { step: 1, done: true, open: false }, 'walking away completes handoff so chain never stalls');
  state = stepQuestText(0, steps.length, 'close');
  assert.deepEqual(state, { step: 0, done: true, open: false }, 'closing via × completes handoff so chain never stalls');
  state = stepQuestText(1, steps.length, 'next');
  assert.equal(state.done, true, 'last Next finishes the card');
});

test('createCompleteCard invokes onDone on × close, walking away, and final Next — while programmatic hide() stays silent', () => {
  const dom = makeFakeDom();
  try {
    const layer = dom.makeNode('div');
    let doneCount = 0;
    const card = createCompleteCard(layer, {
      onDone: () => { doneCount++; },
    });
    const el = layer.children.find((c) => c.className === 'mmo-qdone');
    const nextBtn = el.children[3].children[1];
    const closeBtn = el.children[0].children[2];

    const ann = formatCompletion(
      { title: 'NevadaFIT', fact: 'The bronze John Mackay statue faces the Quad.', xp: 60 },
      { title: 'Where it all began', action: 'Go to Morrill Hall' },
      { paid: true, xp: 60 },
    );

    // 1. Walking away (>12 m) dismisses card and fires onDone to offer/activate the next quest
    card.show(ann);
    assert.equal(card.isOpen, true);
    card.away();
    assert.equal(card.isOpen, false);
    assert.equal(el.hidden, true);
    assert.equal(doneCount, 1, 'walking away must advance the quest chain');

    // 2. Clicking × dismisses card and fires onDone immediately
    card.show(ann);
    assert.equal(card.isOpen, true);
    assert.equal(card.step, 0);
    closeBtn.click();
    assert.equal(card.isOpen, false);
    assert.equal(doneCount, 2, 'closing via × must advance the quest chain');

    // 3. Clicking Next through both pages fires onDone once at the end
    card.show(ann);
    nextBtn.click();
    assert.equal(card.isOpen, true);
    assert.equal(card.step, 1);
    assert.equal(doneCount, 2);
    nextBtn.click();
    assert.equal(card.isOpen, false);
    assert.equal(doneCount, 3);

    // 4. Programmatic hide() (e.g. sign-out / cleanup) hides silently without re-triggering onDone
    card.show(ann);
    card.appendReward('+30 WB');
    card.appendReward('+30 WB'); // idempotent
    const xpBadge = el.children[0].children[1];
    assert.equal(xpBadge.textContent, '+60 XP · +30 WB');
    card.hide();
    assert.equal(card.isOpen, false);
    assert.equal(doneCount, 3, 'programmatic hide must not trigger onDone');

    card.dispose();
  } finally {
    dom.restore();
  }
});

test('mmo/index.js never renders a bare Read button in the quest tracker', () => {
  const src = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /btn\(\s*['"]Read['"]/);
});

test('guide-quest.css hides the tracker and department proximity banner while the completion card is visible', () => {
  const css = readFileSync(new URL('./guide/guide-quest.css', import.meta.url), 'utf8');
  assert.match(css, /:has\(\.mmo-qdone:not\(\[hidden\]\)\)\s+\.mmo-tracker/);
  assert.match(css, /\.mmo-qdone:not\(\[hidden\]\)\)\s+\.yr-bldg-bar/);
});
