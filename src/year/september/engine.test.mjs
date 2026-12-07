import assert from 'node:assert/strict';
import test from 'node:test';
import { LOOK_KEY } from '../../ui/lookstore.js';
import { createYear } from '../engine.js';
import { createHallSpawn } from './runtime.js';
import { withSeptember } from './engine.js';

const AUGUST_KEY = 'unr.year.v1';
const SEPTEMBER_KEY = 'unr.year.september.v1';
const choices = { hall: 'argenta', college: 'engineering' };
const completedAugust = { ...choices, ticks: 4, doneDate: '2026-08-24' };
const septemberStart = { month: 2, ...choices, ticks: 0, doneDate: null, augustDate: completedAugust.doneDate };

function mockStorage(t, descriptor) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, ...descriptor });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  });
}

function memoryStorage(t, august = completedAugust) {
  const entries = new Map();
  if (august) entries.set(AUGUST_KEY, JSON.stringify(august));
  mockStorage(t, { value: {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
    removeItem: (key) => entries.delete(key),
  } });
  return entries;
}

function recordEvents(year) {
  const events = [];
  for (const type of ['chapter', 'tick', 'done']) {
    year.addEventListener(type, ({ detail }) => events.push([type, detail]));
  }
  return events;
}

// Targets on a line let each sample report the geometry of the current checkpoint.
function campus(year) {
  let nowMs = 0;
  let lastX = 0;
  return function visit(x, { onFoot = true, airborne = false, riding = false, dawn = false, sunset = false, elapsedMs } = {}) {
    nowMs += elapsedMs ?? Math.max(1000, Math.abs(x - lastX) * 100);
    lastX = x;
    const august = year.state.month !== 2;
    const target = (august ? [40, 80, 120, 160] : [40, 80, 120])[year.state.ticks];
    const distance = Math.abs(x - target);
    year.sample({
      x, z: 0, onFoot, airborne, riding, dawn, sunset, nowMs,
      inside: distance <= 8,
      outside: distance > (august && year.state.ticks === 0 ? 25 : 8),
    });
  };
}

function walkAugust(visit) {
  visit(0);
  visit(40);
  visit(80);
  visit(100);
  visit(120);
  visit(160, { sunset: true });
}

function startSeptember(year) {
  year.addEventListener('chapter', ({ detail }) => {
    if (detail.ticks === 0) year.beginBell(60, 0);
  });
  year.startSeptember();
  return campus(year);
}

test('the facade delegates August state, events and save until September is explicitly started', (t) => {
  const entries = memoryStorage(t, null);
  const august = createYear();
  const year = withSeptember(august);
  assert.ok(year instanceof EventTarget);
  const baseEvents = recordEvents(august);
  const facadeEvents = recordEvents(year);
  let spawns = 0;
  const capture = () => { spawns += 1; };
  year.addEventListener('chapter', capture);
  year.startSeptember();
  assert.equal(year.state, null);
  year.start(choices.hall, choices.college);
  year.removeEventListener('chapter', capture);
  year.startSeptember();
  assert.equal(year.state, august.state);
  year.resume();
  const visit = campus(year);
  year.jump();
  visit(0);
  visit(40);
  assert.equal(year.state.ticks, 0);
  visit(0);
  walkAugust(visit);
  assert.equal(year.state.ticks, 4);
  assert.equal(year.state, august.state);
  assert.deepEqual(facadeEvents, baseEvents);
  assert.deepEqual(facadeEvents.map(([type, state]) => [type, state.ticks]), [
    ['chapter', 0], ['chapter', 0], ['tick', 1], ['tick', 2], ['tick', 3], ['tick', 4], ['done', 4],
  ]);
  assert.equal(spawns, 1);
  assert.equal(year.persistent, august.persistent);
  assert.ok(!entries.has(SEPTEMBER_KEY));

  const before = entries.get(AUGUST_KEY);
  year.startSeptember();
  year.startSeptember();
  assert.deepEqual(year.state, { ...septemberStart, augustDate: august.state.doneDate });
  assert.equal(entries.get(AUGUST_KEY), before);
  assert.equal(baseEvents.length, 7);
  assert.equal(facadeEvents.length, 8);
});

test('September needs an on-foot approach before an armed bell expires', (t) => {
  memoryStorage(t);
  const year = withSeptember(createYear());
  const events = recordEvents(year);
  year.beginBell(60, 0);
  year.startSeptember();
  assert.equal(year.remainingBell(0), 0);
  const visit = campus(year);
  visit(0);
  visit(40);
  assert.equal(year.state.ticks, 0);
  year.beginBell(4, 5000);
  year.beginBell(100, 6000);
  assert.equal(year.remainingBell(6750), 2.25);
  visit(40);
  assert.equal(year.state.ticks, 0);
  visit(50);
  visit(40, { elapsedMs: 2000 });
  assert.equal(year.remainingBell(9000), 0);
  assert.equal(year.state.ticks, 0);
  visit(50);
  visit(40);
  assert.equal(year.state.ticks, 0);

  year.addEventListener('chapter', () => year.beginBell(6, 0));
  year.retryBell();
  const retry = campus(year);
  retry(40); // A previous attempt's outside sample cannot carry across a retry.
  retry(50);
  retry(40);
  assert.equal(year.state.ticks, 0); // Retrying did not create extra time beyond the new deadline.
  year.retryBell();
  const timely = campus(year);
  timely(0);
  timely(40, { elapsedMs: 4999 });
  assert.equal(year.state.ticks, 1);
  assert.equal(year.remainingBell(1000), 0);
  year.retryBell();
  year.beginBell(60, 1000);
  assert.deepEqual(events.map(([type, state]) => [type, state.ticks]), [
    ['chapter', 0], ['chapter', 0], ['chapter', 0], ['tick', 1],
  ]);
  assert.equal(year.remainingBell(1000), 0);
});

test('mounting during online Retry cooldown cannot cancel the bell at the confirmed hall spawn', (t) => {
  memoryStorage(t);
  const year = withSeptember(createYear());
  const events = new EventTarget();
  const player = { mode: 'walk' };
  let allowTeleport = true;
  const engine = {
    events, player,
    setMode(mode) { player.mode = mode; },
    ctx: { teleport() { if (allowTeleport) events.dispatchEvent(new Event('teleport')); } },
  };
  const spawn = createHallSpawn(engine, year);
  year.addEventListener('chapter', () => spawn.start({ door: { x: 0, z: 0 }, target: () => ({ x: 40, z: 0 }) }, 0));
  year.startSeptember();
  year.jump();
  allowTeleport = false;
  year.retryBell();
  player.mode = 'bike';
  year.jump(); // Mounting sends a modechange while the server cooldown is active.
  const now = performance.now();
  assert.equal(spawn.ready(now + 1000), false);
  assert.equal(year.remainingBell(now), 0);
  allowTeleport = true;
  assert.equal(spawn.ready(now + 2200), true);
  assert.equal(player.mode, 'walk');
  assert.equal(year.remainingBell(now + 2200), 45);
  for (const [x, elapsed] of [[0, 0], [35, 5500]]) {
    year.sample({x, z: 0, nowMs: now + 2200 + elapsed, onFoot: true, outside: x === 0, inside: x === 35});
  }
  assert.equal(year.state.ticks, 1);
});

test('the library requires its own approach and the park completes once when dawn arrives', (t) => {
  const date = new Date('2026-09-12T00:30:00Z');
  t.mock.timers.enable({ apis: ['Date'], now: date });
  const entries = memoryStorage(t);
  const year = withSeptember(createYear());
  const events = recordEvents(year);
  const visit = startSeptember(year);
  visit(120, { dawn: true });
  visit(80);
  assert.equal(year.state.ticks, 0);
  visit(40);
  visit(80); // This target has had no outside observation since the college tick.
  assert.equal(year.state.ticks, 1);
  visit(90);
  visit(80);
  visit(120, { sunset: true });
  assert.equal(year.state.ticks, 2);
  visit(120, { dawn: true });
  visit(120, { dawn: true });
  assert.deepEqual(events.map(([type, state]) => [type, state.ticks]), [
    ['chapter', 0], ['tick', 1], ['tick', 2], ['tick', 3], ['done', 3],
  ]);
  assert.deepEqual(year.state, { ...septemberStart, ticks: 3, doneDate: date.toLocaleDateString('sv-SE') });
  assert.deepEqual(JSON.parse(entries.get(SEPTEMBER_KEY)), year.state);
});

test('off-foot samples cannot earn any tick or carry a building approach into a foot sample', (t) => {
  memoryStorage(t);
  const year = withSeptember(createYear());
  const visit = startSeptember(year);
  for (const [ticks, x] of [40, 80, 120].entries()) {
    visit(x - 20);
    visit(x, { onFoot: false, dawn: true });
    assert.equal(year.state.ticks, ticks);
    if (ticks < 2) {
      visit(x);
      assert.equal(year.state.ticks, ticks);
      visit(x - 20, { onFoot: false });
      visit(x);
      assert.equal(year.state.ticks, ticks);
      visit(x - 20);
    }
    visit(x, { dawn: true });
    assert.equal(year.state.ticks, ticks + 1);
  }
});

test('flight, a fall, and a search jump invalidate the visit until 60 metres on foot', (t) => {
  memoryStorage(t);
  const year = withSeptember(createYear());
  const visit = startSeptember(year);
  for (const [ticks, x] of [40, 80, 120].entries()) {
    visit(x - 10);
    if (ticks === 2) year.jump();
    else visit(x, { airborne: true, onFoot: ticks === 1, dawn: true });
    visit(x, { dawn: true });
    assert.equal(year.state.ticks, ticks);
    visit(x - 30, { onFoot: false });
    visit(x, { onFoot: false });
    visit(x, { dawn: true });
    visit(x - 30);
    visit(x - 1, { dawn: true }); // 59 metres on foot.
    assert.equal(year.state.ticks, ticks);
    visit(x, { dawn: true });
    if (ticks === 0) {
      assert.equal(year.remainingBell(0), 0);
      year.retryBell();
    }
    if (ticks < 2) {
      assert.equal(year.state.ticks, ticks);
      visit(x - 10);
      visit(x);
    }
    assert.equal(year.state.ticks, ticks + 1);
  }
});

test('speed above 20 m/s invalidates a visit and adds no walking distance', (t) => {
  memoryStorage(t);
  const year = withSeptember(createYear());
  const visit = startSeptember(year);
  visit(0);
  visit(40, { elapsedMs: 100 });
  assert.equal(year.state.ticks, 0);
  visit(11);
  visit(40); // The real walk after the displacement is still short.
  assert.equal(year.state.ticks, 0);
  visit(30);
  visit(40);
  assert.equal(year.state.ticks, 0);
  year.retryBell();
  visit(0);
  visit(40);
  assert.equal(year.state.ticks, 1);
});

test('reload resumes from the hall, with a new bell only for the first tick', (t) => {
  const entries = memoryStorage(t);
  const first = withSeptember(createYear());
  startSeptember(first);
  const reloaded = withSeptember(createYear());
  assert.deepEqual(reloaded.state, septemberStart);
  assert.equal(reloaded.persistent, true);
  const events = recordEvents(reloaded);
  const visit = campus(reloaded);
  visit(0);
  visit(40);
  assert.equal(reloaded.remainingBell(0), 0);
  assert.equal(reloaded.state.ticks, 0);
  assert.deepEqual(events, []);

  reloaded.addEventListener('chapter', () => reloaded.beginBell(10, 0));
  reloaded.resume();
  assert.equal(reloaded.remainingBell(0), 10);
  const afterSpawn = campus(reloaded);
  afterSpawn(0);
  afterSpawn(40);
  assert.equal(reloaded.state.ticks, 1);
  assert.deepEqual(events.map(([type, state]) => [type, state.ticks]), [['chapter', 0], ['tick', 1]]);

  const afterCollege = withSeptember(createYear());
  const mid = campus(afterCollege);
  const midEvents = recordEvents(afterCollege);
  afterCollege.addEventListener('chapter', () => afterCollege.beginBell(1, 0));
  afterCollege.resume();
  assert.equal(afterCollege.remainingBell(0), 0);
  mid(0);
  mid(80);
  assert.equal(afterCollege.state.ticks, 2);
  assert.deepEqual(midEvents.map(([type, state]) => [type, state.ticks]), [['chapter', 1], ['tick', 2]]);

  const afterLibrary = withSeptember(createYear());
  const parkEvents = recordEvents(afterLibrary);
  afterLibrary.resume();
  assert.equal(afterLibrary.remainingBell(0), 0);
  campus(afterLibrary)(120, { dawn: true });
  assert.equal(afterLibrary.state.ticks, 3);
  assert.deepEqual(parkEvents.map(([type, state]) => [type, state.ticks]), [
    ['chapter', 2], ['tick', 3], ['done', 3],
  ]);

  const afterDone = withSeptember(createYear());
  assert.deepEqual(afterDone.state, afterLibrary.state);
  const doneEvents = recordEvents(afterDone);
  afterDone.resume();
  campus(afterDone)(120, { dawn: true });
  assert.deepEqual(doneEvents, [['chapter', afterDone.state]]);
  assert.equal(entries.get(AUGUST_KEY), JSON.stringify(completedAugust));
});

test('stale and damaged September saves are ignored until an eligible start', (t) => {
  const entries = memoryStorage(t);
  for (const saved of [
    '{', 'null', '[]',
    ...[
      { hall: 'nye' }, { college: 'science' }, { augustDate: '2025-08-24' }, { month: 1 },
      { ticks: -1 }, { ticks: 4 }, { ticks: '0' }, { ticks: 0.5 },
      { ticks: 2, doneDate: '2026-09-12' }, { ticks: 3 }, { ticks: 3, doneDate: '2026-09-31' },
    ].map((overrides) => JSON.stringify({ ...septemberStart, ...overrides })),
  ]) {
    entries.set(SEPTEMBER_KEY, saved);
    const year = withSeptember(createYear());
    assert.deepEqual(year.state, completedAugust);
    year.startSeptember();
    assert.deepEqual(JSON.parse(entries.get(SEPTEMBER_KEY)), septemberStart);
  }
  for (const august of [null, { ...completedAugust, ticks: 3, doneDate: null }]) {
    if (august) entries.set(AUGUST_KEY, JSON.stringify(august));
    else entries.delete(AUGUST_KEY);
    entries.set(SEPTEMBER_KEY, JSON.stringify(septemberStart));
    const year = withSeptember(createYear());
    year.startSeptember();
    assert.deepEqual(year.state, august);
  }
});

test('reset clears September and August and preserves the look', (t) => {
  const entries = memoryStorage(t);
  entries.set(LOOK_KEY, '{"hair":2}');
  const year = withSeptember(createYear());
  const visit = startSeptember(year);
  visit(0);
  visit(40);
  assert.equal(year.state.ticks, 1);
  year.reset();
  assert.equal(year.state, null);
  assert.equal(withSeptember(createYear()).state, null);
  assert.deepEqual([...entries], [[LOOK_KEY, '{"hair":2}']]);
  year.start(choices.hall, choices.college);
  walkAugust(campus(year));
  year.startSeptember();
  assert.equal(year.state.ticks, 0);
});

test('blocked storage allows both months to play in memory', (t) => {
  mockStorage(t, { get() { throw new Error('Storage blocked'); } });
  const year = withSeptember(createYear());
  year.start(choices.hall, choices.college);
  walkAugust(campus(year));
  const visit = startSeptember(year);
  visit(0);
  visit(40);
  visit(60);
  visit(80);
  visit(120, { dawn: true });
  assert.equal(year.state.ticks, 3);
  assert.equal(year.persistent, false);
  assert.equal(withSeptember(createYear()).state, null);
  year.reset();
  assert.equal(year.state, null);
});

test('a September write failure reports temporary progress and leaves August intact', (t) => {
  mockStorage(t, { value: {
    getItem: (key) => key === AUGUST_KEY ? JSON.stringify(completedAugust) : null,
    setItem() { throw new Error('Storage full'); },
  } });
  const august = createYear();
  const year = withSeptember(august);
  const visit = startSeptember(year);
  assert.equal(august.persistent, true);
  assert.equal(year.persistent, false);
  visit(0);
  visit(40);
  assert.equal(year.state.ticks, 1);
  assert.deepEqual(august.state, completedAugust);
});

test('September progress is temporary if its prerequisite August save failed', (t) => {
  const entries = new Map();
  mockStorage(t, { value: {
    getItem: (key) => entries.get(key) ?? null,
    setItem(key, value) {
      if (key === AUGUST_KEY) throw new Error('August save blocked');
      entries.set(key, value);
    },
  } });
  const year = withSeptember(createYear());
  year.start(choices.hall, choices.college);
  walkAugust(campus(year));
  year.startSeptember();
  assert.ok(entries.has(SEPTEMBER_KEY));
  assert.equal(year.persistent, false);
  assert.equal(withSeptember(createYear()).state, null);
});

test('a jump, broom or ride during the bell requires a new trip from the hall', (t) => {
  memoryStorage(t);
  const year = withSeptember(createYear());
  const visit = startSeptember(year);
  for (const shortcut of ['search', 'broom', 'bike', 'horse']) {
    year.retryBell();
    visit(0);
    if (shortcut === 'search') year.jump();
    else visit(10, { onFoot: false, airborne: shortcut === 'broom', riding: true });
    assert.equal(year.remainingBell(0), 0);
    visit(0);
    visit(31);
    visit(0);
    visit(40);
    assert.equal(year.state.ticks, 0, shortcut);
  }
});

test('riding or flying to the park allows grounded arrival, and preserves a search-jump debt', t => {
  const entries = memoryStorage(t);
  for (const transport of ['bike', 'horse', 'broom', 'search then broom']) {
    entries.set(SEPTEMBER_KEY, JSON.stringify({...septemberStart, ticks: 2}));
    const year = withSeptember(createYear());
    year.resume();
    const visit = campus(year);
    if (transport.startsWith('search')) year.jump();
    visit(10, {onFoot: false, riding: true, airborne: transport.includes('broom')});
    visit(120, {onFoot: false, riding: true, airborne: transport.includes('broom'), dawn: true});
    assert.equal(year.state.ticks, 2);
    visit(120, {dawn: true});
    if (transport.startsWith('search')) {
      assert.equal(year.state.ticks, 2);
      visit(85); visit(120, {dawn: true});
    }
    assert.equal(year.state.ticks, 3, transport);
  }
});
