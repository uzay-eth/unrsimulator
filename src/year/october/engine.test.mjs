import assert from 'node:assert/strict';
import test from 'node:test';
import { createYear } from '../engine.js';
import { withSeptember } from '../september/engine.js';
import { withOctober } from './engine.js';

const choices = { hall: 'argenta', college: 'engineering' };
const august = { ...choices, ticks: 4, doneDate: '2026-08-01' };
const september = { month: 2, ...choices, ticks: 3, augustDate: august.doneDate, doneDate: '2026-09-01' };
const october = { month: 3, ...choices, ticks: 0, augustDate: august.doneDate, septemberDate: september.doneDate, doneDate: null };
const augKey = 'unr.year.v1', sepKey = 'unr.year.september.v1', octKey = 'unr.year.october.v1';

function storage(t, prior = september) {
  const entries = new Map([[augKey, JSON.stringify(august)], [sepKey, JSON.stringify(prior)], ['look', 'mine']]);
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
    removeItem: key => entries.delete(key),
  } });
  return entries;
}

const load = () => withOctober(withSeptember(createYear()));
function walker(year) {
  let nowMs = 0;
  return (x, options = {}) => {
    nowMs += options.dt ?? 10_000;
    const distance = Math.abs(x - [100, 200, 200][year.state.ticks]);
    year.sample({ x, z: 0, onFoot: true, inside: distance <= 5, outside: distance > 10, nowMs, ...options });
  };
}

test('October delegates earlier chapters and requires a completed September', t => {
  const entries = storage(t, { ...september, ticks: 2, doneDate: null });
  const year = load();
  let chapters = 0;
  year.addEventListener('chapter', () => chapters++);
  year.startOctober();
  assert.equal(year.state.month, 2);
  assert.equal(entries.has(octKey), false);
  year.resume();
  assert.equal(chapters, 1);
  year.sample({ x: 0, z: 0, nowMs: 0, onFoot: true, inside: true, dawn: true });
  assert.equal(year.state.ticks, 3);
  year.startOctober();
  assert.equal(chapters, 2);
  assert.equal(year.state.month, 3);
});

test('route requires two ordered entries, then an explicit paint completion', t => {
  const entries = storage(t);
  const year = load(), walk = walker(year), events = [];
  for (const type of ['chapter', 'tick', 'done']) year.addEventListener(type, e => events.push([type, e.detail.ticks]));
  year.startOctober();
  year.startOctober();
  assert.deepEqual(year.state, october);
  walk(200);
  walk(100);
  walk(200); // must approach the second stop from outside its own ring
  assert.equal(year.state.ticks, 1);
  walk(150);
  walk(200);
  assert.equal(year.finishAtN(), false);
  walk(200);
  assert.equal(year.atN, true);
  walk(210);
  assert.equal(year.finishAtN(), false);
  walk(200);
  assert.equal(year.finishAtN(), true);
  assert.equal(year.finishAtN(), false);
  assert.match(year.state.doneDate, /^\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual(events, [['chapter', 0], ['tick', 1], ['tick', 2], ['tick', 3], ['done', 3]]);
  assert.equal(entries.get(augKey), JSON.stringify(august));
  assert.equal(entries.get(sepKey), JSON.stringify(september));
  assert.deepEqual(load().state, year.state);
  year.reset();
  assert.deepEqual([...entries.keys()], ['look']);
  assert.equal(year.state, null);
});

for (const shortcut of ['jump', 'broom', 'mount', 'displacement']) {
  test(shortcut + ' requires 60 metres of grounded walking before painting', t => {
    const entries = storage(t);
    entries.set(octKey, JSON.stringify({ ...october, ticks: 2 }));
    const year = load(), walk = walker(year);
    walk(200);
    assert.equal(year.atN, false); // a stored route is inactive until resumed
    year.resume();
    walk(200);
    if (shortcut === 'jump') year.jump();
    if (shortcut === 'broom') walk(200, { airborne: true });
    if (shortcut === 'mount') walk(200, { riding: true });
    if (shortcut === 'displacement') walk(250, { dt: 1 });
    if (shortcut === 'displacement') walk(250, { onFoot: false });
    walk(200);
    assert.equal(year.atN, false);
    walk(229);
    walk(200);
    assert.equal(year.atN, false);
    walk(201);
    walk(200);
    assert.equal(year.atN, true);
    walk(200, { onFoot: false });
    assert.equal(year.finishAtN(), false);
  });
}

test('damaged or unrelated October saves fall back to the completed September', t => {
  const entries = storage(t);
  for (const patch of [{ hall: 'different' }, { month: 2 }, { augustDate: '2026-01-01' },
    { septemberDate: '2026-09-02' }, { ticks: 1.5 }, { ticks: 2, doneDate: '2026-10-01' },
    { ticks: 3, doneDate: '2026-02-30' }]) {
    entries.set(octKey, JSON.stringify({ ...october, ...patch }));
    assert.deepEqual(load().state, september);
  }
  entries.set(octKey, '{');
  assert.deepEqual(load().state, september);
});

test('a shortcut to an arrival needs a new entry after walking off its debt', t => {
  storage(t);
  const year = load(), walk = walker(year);
  year.startOctober();
  walk(80);
  year.jump();
  walk(100);
  walk(85);
  walk(100);
  assert.equal(year.state.ticks, 0);
  walk(85);
  walk(100);
  assert.equal(year.state.ticks, 1);
});

test('an October storage write failure preserves playable in-memory progress', t => {
  const entries = storage(t);
  const year = load(), walk = walker(year);
  t.mock.method(globalThis.localStorage, 'setItem', () => { throw new Error('storage full'); });
  year.startOctober();
  walk(0);
  walk(100);
  assert.equal(year.state.ticks, 1);
  assert.equal(year.persistent, false);
  assert.deepEqual(load().state, september);
  assert.equal(entries.has(octKey), false);
});

test('a quantized clock permits a nearby click without letting clicks pay walking debt', t => {
  storage(t);
  const year = load(), walk = walker(year);
  year.startOctober();
  for (const x of [0, 100, 150, 200, 200]) walk(x);
  walk(200.06, { dt: 0 });
  assert.equal(year.atN, true);
  year.jump();
  for (let i = 0; i < 100; i++) {
    walk(200, { dt: 0 });
    walk(201, { dt: 0 });
  }
  assert.equal(year.atN, false);
  for (const x of [180, 160, 180, 200]) walk(x);
  assert.equal(year.atN, true);
});
