import assert from 'node:assert/strict';
import test from 'node:test';
import { LOOK_KEY } from '../ui/lookstore.js';
import { createYear } from './engine.js';

const SAVE_KEY = 'unr.year.v1';
const choices = { hall: 'argenta', college: 'engineering' };

function mockStorage(t, descriptor) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, ...descriptor });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  });
}

function memoryStorage(t) {
  const entries = new Map();
  mockStorage(t, { value: {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
    removeItem: (key) => entries.delete(key),
  } });
  return entries;
}

// Model the geometry adapter on a line. Only the current tick's target is measured.
function campus(year, spawn = 120) {
  let lastX = spawn;
  let nowMs = 0;
  return function at(x, { onFoot = true, airborne = false, sunset = false, elapsedMs } = {}) {
    nowMs += elapsedMs ?? Math.max(1000, Math.abs(x - lastX) * 200);
    lastX = x;
    const ticks = year.state?.ticks ?? 0;
    const distance = Math.abs(x - ticks * 60);
    const radius = [12, 8, 8, 30][ticks];
    year.sample({ x, z: 0, onFoot, airborne, nowMs, sunset, inside: distance <= radius, outside: distance > (ticks === 0 ? 25 : radius) });
  };
}

function start(year) {
  year.start(choices.hall, choices.college);
  return campus(year);
}

function walkToLake(at) {
  at(120);
  at(0);
  at(60);
  at(90);
  at(120);
  at(180);
}

function recordEvents(year) {
  const log = [];
  for (const type of ['chapter', 'tick', 'done']) {
    year.addEventListener(type, ({ detail }) => log.push([type, detail]));
  }
  return log;
}

test('August advances through all four targets in order', (t) => {
  memoryStorage(t);
  const year = createYear();
  assert.ok(year instanceof EventTarget);
  const log = recordEvents(year);
  const at = start(year);

  at(120); // Starting at Argenta cannot tick Pack Place.
  at(180, { sunset: true });
  at(60);
  assert.equal(year.state.ticks, 0);
  at(12);
  assert.equal(year.state.ticks, 1);

  at(120);
  at(180, { sunset: true });
  at(60, { onFoot: false });
  assert.equal(year.state.ticks, 1);
  at(60);
  assert.equal(year.state.ticks, 2);

  at(120); // No outside observation for the current target since earning tick 2.
  at(180, { sunset: true });
  assert.equal(year.state.ticks, 2);
  at(128);
  assert.equal(year.state.ticks, 3);
  at(211, { sunset: true });
  assert.equal(year.state.ticks, 3);
  at(210, { sunset: true });
  assert.equal(year.state.ticks, 4);
  assert.deepEqual(log.map(([type, detail]) => [type, detail.ticks]), [
    ['chapter', 0], ['tick', 1], ['tick', 2], ['tick', 3], ['tick', 4], ['done', 4],
  ]);
  assert.deepEqual(log[0][1], { ...choices, ticks: 0, doneDate: null });
});

test('the statue requires an on-foot entry after being beyond 25 metres', (t) => {
  memoryStorage(t);
  const year = createYear();
  const at = start(year);

  at(25);
  at(12);
  assert.equal(year.state.ticks, 0);
  at(26);
  at(12, { onFoot: false });
  at(12);
  assert.equal(year.state.ticks, 0);
  at(26);
  at(12);
  assert.equal(year.state.ticks, 1);
});

test('a search jump onto the statue clears the approach and requires 60 metres on foot', (t) => {
  memoryStorage(t);
  const year = createYear();
  const at = start(year);

  at(40);
  year.jump();
  at(0, { elapsedMs: 16 });
  at(0);
  assert.equal(year.state.ticks, 0);

  at(40, { onFoot: false });
  at(0, { onFoot: false });
  at(0);
  at(35);
  at(11); // 59 metres on foot, with an otherwise valid approach.
  assert.equal(year.state.ticks, 0);
  at(12); // 60 metres, still inside from the ineligible entry.
  assert.equal(year.state.ticks, 0);
  at(26);
  at(12);
  assert.equal(year.state.ticks, 1);
});

test('a jump to the lake blocks sunset presence until 60 metres have been walked', (t) => {
  memoryStorage(t);
  const year = createYear();
  const at = start(year);
  at(120);
  at(0);
  at(60);
  at(90);
  at(120);
  assert.equal(year.state.ticks, 3);

  year.jump();
  at(180, { sunset: true }); // Even a jump that fits the elapsed time must invalidate presence.
  at(180, { sunset: true });
  at(209, { sunset: true });
  at(179, { sunset: true });
  assert.equal(year.state.ticks, 3);
  at(180, { sunset: true });
  assert.equal(year.state.ticks, 4);
});

test('a displacement above 20 metres per second cannot count as walking or arrival', (t) => {
  memoryStorage(t);
  const year = createYear();
  const at = start(year);
  at(120);
  at(0);
  at(60);
  at(90);
  at(120);
  at(180, { elapsedMs: 100, sunset: true });
  assert.equal(year.state.ticks, 3);
  at(209, { sunset: true });
  at(179, { sunset: true });
  assert.equal(year.state.ticks, 3);
  at(180, { sunset: true });
  assert.equal(year.state.ticks, 4);
});

test('standing at the lake completes August once when the sky reaches sunset', (t) => {
  const instant = new Date('2026-12-03T00:30:00Z');
  const localDay = instant.toLocaleDateString('sv-SE');
  t.mock.timers.enable({ apis: ['Date'], now: instant });
  const entries = memoryStorage(t);
  const year = createYear();
  const log = recordEvents(year);
  const at = start(year);
  walkToLake(at);

  at(180, { elapsedMs: 999, sunset: true });
  assert.equal(year.state.ticks, 3);
  at(180, { elapsedMs: 1, sunset: true });
  at(180, { sunset: true });
  assert.deepEqual(log.slice(-2), [
    ['tick', { ...choices, ticks: 4, doneDate: localDay }],
    ['done', { ...choices, ticks: 4, doneDate: localDay }],
  ]);
  assert.equal(log.filter(([type]) => type === 'done').length, 1);
  assert.deepEqual(JSON.parse(entries.get(SAVE_KEY)), year.state);
});

test('reloading mid-August restores the selections and ticks and resumes the next target', (t) => {
  memoryStorage(t);
  const first = createYear();
  const at = start(first);
  at(120);
  at(0);
  at(60);

  const reloaded = createYear();
  assert.deepEqual(reloaded.state, { ...choices, ticks: 2, doneDate: null });
  assert.equal(reloaded.persistent, true);
  const log = recordEvents(reloaded);
  const visit = campus(reloaded);
  visit(90);
  visit(120);
  assert.equal(reloaded.state.ticks, 2);

  reloaded.resume();
  assert.deepEqual(log, [['chapter', first.state]]);
  visit(120);
  assert.equal(reloaded.state.ticks, 2);
  visit(90);
  visit(120);
  assert.equal(reloaded.state.ticks, 3);
});

test('reloading after August exposes the dated completion for the year page and September door', (t) => {
  memoryStorage(t);
  const first = createYear();
  const at = start(first);
  walkToLake(at);
  at(180, { sunset: true });

  const reloaded = createYear();
  assert.deepEqual(reloaded.state, first.state);
  assert.equal(reloaded.state.ticks, 4);
  assert.match(reloaded.state.doneDate, /^\d{4}-\d{2}-\d{2}$/);
  const log = recordEvents(reloaded);
  reloaded.resume();
  campus(reloaded)(180, { sunset: true });
  assert.deepEqual(log, [['chapter', first.state]]);
});

test('Start over removes the year save and leaves the existing look', (t) => {
  const entries = memoryStorage(t);
  const look = '{"style":"student","hair":2}';
  entries.set(LOOK_KEY, look);
  const year = createYear();
  const at = start(year);
  at(120);
  at(0);
  assert.equal(year.state.ticks, 1);

  year.start('sierra', 'science');
  assert.deepEqual(year.state, { ...choices, ticks: 1, doneDate: null });
  year.reset();
  assert.equal(year.state, null);
  assert.equal(createYear().state, null);
  assert.deepEqual([...entries], [[LOOK_KEY, look]]);
  year.start('sierra', 'science');
  assert.deepEqual(year.state, { hall: 'sierra', college: 'science', ticks: 0, doneDate: null });
});

test('private storage throwing on access still permits a full playthrough in memory', (t) => {
  mockStorage(t, { get() { throw new Error('Storage blocked'); } });
  const year = createYear();
  assert.equal(year.persistent, false);
  const at = start(year);
  walkToLake(at);
  at(180, { sunset: true });
  assert.equal(year.state.ticks, 4);
  assert.equal(createYear().state, null);
  year.reset();
  assert.equal(year.state, null);
});

test('a write failure reports the year as temporary without losing play progress', (t) => {
  mockStorage(t, { value: {
    getItem: () => null,
    setItem() { throw new Error('Storage full'); },
  } });
  const year = createYear();
  const at = start(year);
  assert.equal(year.persistent, false);
  at(120);
  at(0);
  assert.equal(year.state.ticks, 1);
});

test('flying and falling over each target gives no credit until 60 m walked after landing', (t) => {
  memoryStorage(t);
  const year = createYear();
  const at = start(year);
  for (const x of [0, 60, 120, 180]) {
    const before = year.state.ticks;
    at(x - 40);
    at(x, { airborne: true, onFoot: false, sunset: true });
    at(x, { airborne: true, onFoot: true, sunset: true });
    at(x, { sunset: true });
    assert.equal(year.state.ticks, before);
    at(x - 31);
    at(x, { sunset: true });
    assert.equal(year.state.ticks, before + 1);
  }
});
