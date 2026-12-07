import assert from 'node:assert/strict';
import test from 'node:test';
import { withOctober } from './engine.js';
import { octoberActions, updateOctober } from './runtime.js';

function fixture(t, query = '') {
  const prior = Object.assign(new EventTarget(), { state: { month: 2, hall: 'argenta', college: 'engineering',
    ticks: 3, augustDate: '2026-08-01', doneDate: '2026-09-01' }, reset() { this.state = null; } });
  const year = withOctober(prior);
  let time = 0, resolveRound, paints = 0, unavailable = false, overlay = false;
  t.mock.method(performance, 'now', () => time);
  const previousDocument = globalThis.document;
  globalThis.document = { querySelector: () => overlay };
  t.after(() => {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  });
  const player = { x: 0, z: 0, speed: 1, mode: 'walk', grounded: true };
  const engine = { player, playing: true, params: new URLSearchParams(query) };
  let chapter = {
    measure(ticks, x) {
      const distance = Math.abs(x - [50, 100, 100][ticks]);
      return { distance, inside: distance < 5, outside: distance > 10 };
    },
    draw(ticks, dt) { assert.equal(ticks, year.state.ticks); assert.equal(dt, 0.1); },
    paint() { paints++; return new Promise(resolve => { resolveRound = resolve; }); },
  };
  const actions = octoberActions(engine, year, () => chapter, () => unavailable, () => {}, {});
  actions.start();
  let hud, last = -Infinity;
  const frame = x => {
    player.x = x;
    time += 5000;
    last = updateOctober(engine, year, chapter, { update(info) { hud = info; } }, false, last, 0.1);
    return hud;
  };
  frame(0);
  frame(50);
  frame(60);
  frame(100);
  assert.deepEqual(frame(100), { distance: 0, moving: true, atN: true });
  return { actions, year, frame, player, engine, get paints() { return paints; },
    settle: v => resolveRound(v), overlay: v => { overlay = v; }, unavailable: v => { unavailable = v; },
    replace() { chapter = { ...chapter }; } };
}

test('opening or cancelling the painting round awards nothing, contribution completes once', async t => {
  const f = fixture(t);
  const result = f.actions.paint();
  assert.equal(f.paints, 1);
  assert.equal(await f.actions.paint(), false);
  assert.equal(f.year.state.ticks, 2);
  f.settle(false);
  assert.equal(await result, false);
  const retry = f.actions.paint();
  f.settle(true);
  assert.equal(await retry, true);
  assert.equal(f.year.state.ticks, 3);
  assert.deepEqual(f.frame(100), { distance: 0, moving: true, atN: false });
  assert.equal(await f.actions.paint(), false);
});

test('paint checks the live position, grounded mode, spawn and overlay even between frames', async t => {
  const f = fixture(t);
  f.overlay(true);
  assert.equal(f.frame(100).atN, false);
  assert.equal(await f.actions.paint(), false);
  f.overlay(false);
  f.unavailable(true);
  assert.equal(await f.actions.paint(), false);
  f.unavailable(false);
  f.player.grounded = false;
  assert.equal(await f.actions.paint(), false);
  f.player.grounded = true;
  f.player.x = 115;
  assert.equal(await f.actions.paint(), false);
  f.player.x = 100;
  f.player.mode = 'horse';
  assert.equal(await f.actions.paint(), false);
  assert.equal(f.paints, 0);
});

test('the final checklist keeps the paint action available until it closes for painting', async t => {
  const f = fixture(t);
  let checklistOpen = true;
  globalThis.document.querySelector = selector => checklistOpen && selector.includes('.yr-list:');
  assert.equal(f.frame(100).atN, true);
  assert.equal(await f.actions.paint(), false);
  checklistOpen = false;
  const result = f.actions.paint();
  assert.equal(f.paints, 1);
  f.settle(true);
  assert.equal(await result, true);
});

test('group painting switched off leaves a grounded place-only finish and honors the visit opt-out', async t => {
  const f = fixture(t, 'paintn=0');
  assert.equal(f.actions.allowBrush, false);
  assert.equal(await f.actions.paint(), false);
  f.player.mode = 'bike';
  assert.equal(f.actions.visit(), false);
  f.player.mode = 'walk';
  // Riding incurred the normal 60 m approach requirement. Walk it before returning.
  for (const x of [90, 70, 50, 70, 90, 100]) f.frame(x);
  assert.equal(f.actions.visit(), true);
  assert.equal(f.actions.visit(), false);
  assert.equal(f.year.state.ticks, 3);
  assert.equal(f.paints, 0);
});

for (const reason of ['reset', 'resume', 'shortcut', 'left the ring']) {
  test('an open round cannot complete after ' + reason, async t => {
    const f = fixture(t);
    const result = f.actions.paint();
    if (reason === 'reset') f.year.reset();
    if (reason === 'resume') { f.year.resume(); f.replace(); }
    if (reason === 'shortcut') f.year.jump();
    if (reason === 'left the ring') f.player.x = 125;
    f.settle(true);
    assert.equal(await result, false);
    assert.ok(f.year.state === null || f.year.state.ticks === 2);
  });
}

test('the optional ride rechecks the caption, Church Fine Arts and grounded arrival before moving', t => {
  const player = { x: 1, z: 0, grounded: true, mode: 'walk' };
  const trail = { x: -1138, z: -1496 };
  const state = { month: 3, ticks: 1 };
  let caption = true, pending = false, calls = 0;
  const engine = { player, playing: true, params: new URLSearchParams(), ctx: {
    teleport(x, z) { calls++; Object.assign(player, { x, z }); }
  } };
  const original = globalThis.document;
  globalThis.document = { querySelector: selector => selector.includes('.yr-say') && caption };
  t.after(() => { if (original) globalThis.document = original; else delete globalThis.document; });
  const chapter = { measure: (i, x) => ({ inside: i === 0 && x === 1 }), target: () => trail };
  const actions = octoberActions(engine, {state}, () => chapter, () => pending, () => {}, {});
  actions.ride();
  caption = false;
  assert.equal(actions.canRide(), true);
  for (const [key, val] of [['grounded', false], ['mode', 'bike'], ['x', 5]]) {
    const old = player[key];
    player[key] = val;
    actions.ride();
    player[key] = old;
  }
  pending = true;
  actions.ride();
  pending = false;
  state.ticks = 2;
  actions.ride();
  assert.equal(calls, 0);
  state.ticks = 1;
  actions.ride();
  assert.equal(calls, 1);
  const distance = Math.hypot(player.x - trail.x, player.z - trail.z);
  assert.ok(distance >= 150 && distance <= 200);
  assert.equal(state.ticks, 1);
  actions.ride();
  assert.equal(calls, 1);
});
