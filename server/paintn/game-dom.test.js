// The painting game's event handlers, driven without a browser: a minimal stand-in for the DOM (elements that keep
// their children, classes and listeners; a 2D context that accepts every call). It exercises the paths a still cannot:
// pointer events with coalesced points and equal time stamps, a lost pointer capture, the cards, a refused canvas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GRID_W, GRID_H, COAT, emptyPatches } from './rules.js';
import { openGame } from '../../src/paintn/game.js';

function fakeDom({ noCanvas = false, w = 390, h = 844, draws = null } = {}) {
  const ctx2d = () => new Proxy({}, { get: (t, k) => (k in t ? t[k] : draws && k === 'drawImage' ? (...a) => draws.push(a) : k === 'createImageData' ? (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) : k === 'createLinearGradient' ? () => ({ addColorStop() {} }) : () => {}), set: (t, k, v) => { t[k] = v; return true; } });
  const make = (tag) => {
    const e = {
      tag, className: '', textContent: '', type: '', hidden: false, children: [], parent: null, style: {}, listeners: {}, width: 0, height: 0,
      clientWidth: w, clientHeight: h, offsetHeight: tag === 'div' ? 64 : 0,
      classList: { set: new Set(), add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); }, toggle(c, on) { if (on) this.set.add(c); else this.set.delete(c); }, contains(c) { return this.set.has(c); } },
      append(...k) { for (const c of k) { c.parent = e; e.children.push(c); } }, appendChild(c) { c.parent = e; e.children.push(c); return c; },
      replaceChildren(...k) { e.children = []; e.append(...k); },
      remove() { if (e.parent) e.parent.children = e.parent.children.filter((c) => c !== e); e.parent = null; },
      addEventListener(t, fn) { (e.listeners[t] ||= []).push(fn); },
      fire(t, ev = {}) { for (const fn of e.listeners[t] || []) fn({ type: t, preventDefault() {}, stopPropagation() {}, target: e, ...ev }); },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 390, height: 844 }),
      getContext: () => (noCanvas ? null : ctx2d()), setPointerCapture() {}, focus() {},
      find(pred) { for (const c of e.children) { if (pred(c)) return c; const d = c.find(pred); if (d) return d; } return null; },
    };
    return e;
  };
  const body = make('body');
  const frames = [];
  const g = globalThis, saved = {};
  const set = (k, v) => { saved[k] = Object.getOwnPropertyDescriptor(g, k); Object.defineProperty(g, k, { value: v, configurable: true, writable: true }); };
  set('document', { createElement: make, body });
  set('window', { devicePixelRatio: 2 });
  set('requestAnimationFrame', (fn) => { frames.push(fn); return frames.length; });
  set('cancelAnimationFrame', () => {});
  set('addEventListener', () => {});
  set('removeEventListener', () => {});
  return {
    body, frames,
    tick(ms) { const fn = frames.pop(); if (fn) fn(ms); },
    restore() { for (const [k, d] of Object.entries(saved)) { if (d) Object.defineProperty(g, k, d); else delete g[k]; } },
  };
}
const button = (root, text) => root.find((c) => c.tag === 'button' && c.textContent === text);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('game: a round by pointer events, from the intro card to the result card and back', async () => {
  const dom = fakeDom();
  try {
    let closed = 0, sent = null;
    const game = openGame({
      patches: emptyPatches(), mode: 'shared', counts: true, palette: {},
      onFinish: async (gains) => { sent = gains; return { counted: true, added: 0.04, capped: true }; },
      today: () => ({ percent: 4, painters: 1, fresh: false }), onClose: () => { closed++; },
    });
    assert.equal(dom.body.children.length, 1);
    const root = dom.body.children[0], canvas = root.find((c) => c.tag === 'canvas');
    assert.equal(game.phase, 'ready');
    // nothing paints before Start
    canvas.fire('pointerdown', { pointerId: 1, clientX: 60, clientY: 500, timeStamp: 10 });
    assert.equal(game.model.used, 0);
    assert.ok(button(root, 'Not now'), 'there is a way back from the intro card');
    button(root, 'Start painting').fire('click');
    assert.equal(game.phase, 'play');
    // where the letter is on this 390x844 screen (the same sums as layout())
    const top = 64 + 14, s = Math.min((390 - 44) / GRID_W, (844 - top - 26) / GRID_H), x0 = (390 - GRID_W * s) / 2, y0 = top + (844 - top - 26 - GRID_H * s) / 2;
    const at = (cx, cy) => ({ clientX: x0 + cx * s, clientY: y0 + cy * s });
    // one steady stroke down the left leg: move events that carry three coalesced points with the same time stamp
    canvas.fire('pointerdown', { pointerId: 1, ...at(6, 2), timeStamp: 1000 });
    let t = 1000;
    for (let y = 3; y <= 57; y += 3) {
      t += 250; // 12 cells per second
      const pts = [y - 2, y - 1, y].map((yy) => ({ ...at(6, yy), timeStamp: t }));
      canvas.fire('pointermove', { pointerId: 1, ...at(6, y), timeStamp: t, getCoalescedEvents: () => pts });
    }
    assert.equal(game.model.thin, false, 'equal time stamps inside one event do not read as a fast stroke');
    canvas.fire('pointermove', { pointerId: 2, ...at(40, 30), timeStamp: t + 10 }); // another finger: ignored
    canvas.fire('lostpointercapture', { pointerId: 1 });                              // the capture is taken away: the stroke ends
    assert.equal(game.model.last, null);
    const cover = game.model.cover();
    assert.ok(cover[0] + cover[1] + cover[2] + cover[3] > 100, `the stroke painted the left leg: ${cover.slice(0, 4)}`);
    const used = game.model.used;
    canvas.fire('pointermove', { pointerId: 1, ...at(30, 30), timeStamp: t + 500 }); // no finger down: nothing
    assert.equal(game.model.used, used);
    // a new stroke works after the lost capture; a move with a zero time stamp does not break it
    canvas.fire('pointerdown', { pointerId: 3, ...at(42, 50), timeStamp: 0 });
    canvas.fire('pointermove', { pointerId: 3, ...at(42, 44), timeStamp: 0 });
    canvas.fire('pointerup', { pointerId: 3 });
    assert.ok(game.model.used > used && Number.isFinite(game.model.used));
    dom.tick(performance.now() + 16); // one frame draws without throwing
    button(root, 'Done').fire('click');
    assert.equal(game.phase, 'over');
    await sleep(20);
    assert.ok(Array.isArray(sent) && sent.length === 12 && sent.every((v) => Number.isInteger(v) && v >= 0 && v <= COAT));
    assert.ok(root.find((c) => /share of today/.test(c.textContent)), 'the card says the network has painted its share');
    button(root, 'Back to campus').fire('click');
    assert.equal(closed, 1); assert.equal(dom.body.children.length, 0);
    game.close(); assert.equal(closed, 1); // closing twice is one close
  } finally { dom.restore(); }
});

test('game: a phone that refuses another 2D canvas gets an error before anything is on screen', () => {
  const dom = fakeDom({ noCanvas: true });
  try {
    let closed = 0;
    assert.throws(() => openGame({ patches: emptyPatches(), mode: 'local', counts: true, palette: {}, onFinish: async () => null, onClose: () => { closed++; } }), /no 2D canvas/);
    assert.equal(dom.body.children.length, 0, 'no overlay is left on top of the campus');
    assert.equal(dom.frames.length, 0);
  } finally { dom.restore(); }
});

// The October chapter's round (it binds the keyboard brush) docks its result card at the bottom of a portrait phone
// and draws the whole letter above it; the standalone round and wider screens keep the centred card.
async function resultLayout({ october, w = 390, h = 844 }) {
  const draws = [];
  const dom = fakeDom({ w, h, draws });
  try {
    const game = openGame({
      patches: emptyPatches(), mode: 'shared', counts: true, palette: {},
      ...(october ? { keyboardHint: 'Arrow keys paint.', dockPhoneResult: true } : {}),
      onFinish: async () => ({ counted: true, added: 0.04 }),
      today: () => ({ percent: 4, painters: 1, fresh: false }), onClose: () => {},
    });
    const root = dom.body.children[0], card = root.find((c) => /paintn-card/.test(c.className));
    const letter = () => { draws.length = 0; dom.tick(performance.now()); return draws.filter((a) => a.length === 5 && a[0] !== draws[0][0]).pop(); };
    button(root, 'Start painting').fire('click');
    assert.equal(root.classList.contains('yr-oct-docked'), false, 'nothing docks while painting');
    const during = letter();
    // the real result card on this screen: about 300 px tall, 12 px above the bottom edge
    card.offsetHeight = 300; card.offsetTop = h - 312;
    button(root, 'Done').fire('click');
    await sleep(20);
    assert.ok(button(root, 'Back to campus'), 'the result card is up');
    return { root, during, after: letter(), dom };
  } finally { dom.restore(); }
}

test('game: October on a 390x844 phone docks the result card and keeps the whole letter above it', async () => {
  const { root, during, after } = await resultLayout({ october: true });
  assert.equal(root.classList.contains('yr-oct-docked'), true);
  const [, x, y, lw, lh] = after;
  assert.ok(y >= 64 + 14, 'below the bar');
  assert.ok(y + lh <= 844 - 312 - 12, `the letter ends above the card: ${y + lh}`);
  assert.ok(x >= 0 && x + lw <= 390, 'the letter is inside the screen');
  assert.ok(lh > during[4] * 0.6, `the letter is still large: ${lh} of ${during[4]}`);
  assert.ok(Math.abs(lw / lh - GRID_W / GRID_H) < 1e-6, 'same proportions');
});

test('game: the standalone round and a wide screen keep the centred result card and the same letter', async () => {
  for (const opts of [{ october: false }, { october: true, w: 1280, h: 800 }, { october: true, w: 844, h: 390 }]) {
    const { root, during, after } = await resultLayout(opts);
    assert.equal(root.classList.contains('yr-oct-docked'), false, JSON.stringify(opts));
    assert.deepEqual(after.slice(1), during.slice(1), `letter unchanged: ${JSON.stringify(opts)}`);
  }
});
