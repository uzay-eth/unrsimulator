// The First Year with the game open in several tabs (#194). Each tab is its own engine chain (August, September,
// October) over ONE storage. A write reaches the other open tabs as a `storage` event that waits in that tab's queue
// until the test delivers it: late, in another order, or twice. A tab that comes back from the back/forward cache
// lost its queue and gets `pageshow` with `persisted`. The chain is also built with `globalThis.localStorage` set to
// the tab's view, so the same tests run against engines that take no `env`.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createYear } from './engine.js';
import { withSeptember } from './september/engine.js';
import { septemberActions, updateSeptember } from './september/runtime.js';
import { withOctober } from './october/engine.js';
import { octoberActions, updateOctober } from './october/runtime.js';

const AUG = 'unr.year.v1';
const SEP = 'unr.year.september.v1';
const OCT = 'unr.year.october.v1';
const KEYS = [AUG, SEP, OCT];
const hall = 'argenta';
const college = 'engineering';
const augustDone = { hall, college, ticks: 4, doneDate: '2026-08-20' };
const septemberDone = { month: 2, hall, college, ticks: 3, doneDate: '2026-09-21', augustDate: augustDone.doneDate };
const octoberDone = { month: 3, hall, college, ticks: 3, doneDate: '2026-10-15', augustDate: augustDone.doneDate, septemberDate: septemberDone.doneDate };

function createProfile(seed = {}) {
  const store = new Map(Object.entries(seed).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  const tabs = new Set();
  let names = 0;

  function build(env) {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: () => env.storage });
    try {
      return withOctober(withSeptember(createYear(env), env), env);
    } finally {
      if (original) Object.defineProperty(globalThis, 'localStorage', original);
      else delete globalThis.localStorage;
    }
  }

  const profile = {
    store,
    tabs,
    raw: (key) => store.get(key) ?? null,
    json: (key) => (store.has(key) ? JSON.parse(store.get(key)) : null),
    put(key, value) { store.set(key, typeof value === 'string' ? value : JSON.stringify(value)); },
    /** What a reload would show: a chain over the store that hears nothing and writes nothing. */
    reload() {
      return build({ storage: { getItem: (k) => store.get(k) ?? null, setItem() {}, removeItem() {} }, on() {} });
    },
    deliverAll({ reverse = false, twice = false } = {}) {
      let n = 0;
      for (const tab of [...tabs]) {
        const queue = tab.queue.splice(0);
        if (reverse) queue.reverse();
        for (const event of twice ? [...queue, ...queue] : queue) { tab.fire('storage', event); n++; }
      }
      return n;
    },
    open({ blocked = false, full = false } = {}) {
      const listeners = new Map();
      const tab = {
        name: `tab${++names}`,
        queue: [],
        log: [],
        walking: false,
        now: 0,
        closed: false,
        fire(type, event = {}) { for (const cb of listeners.get(type) ?? []) cb(event); },
        deliver(index = 0) {
          const [event] = tab.queue.splice(index, 1);
          if (event) tab.fire('storage', event);
          return event;
        },
        /** The page comes back from the back/forward cache: the events sent meanwhile never arrive. */
        pageshow() { tab.queue.length = 0; tab.fire('pageshow', { persisted: true }); },
        close() { tab.closed = true; tabs.delete(tab); tab.queue.length = 0; },
      };
      const write = (key, value) => {
        if (full && value !== null) throw new Error('QuotaExceededError');
        const oldValue = store.get(key) ?? null;
        if (value === null) store.delete(key); else store.set(key, value);
        if (oldValue === value) return;
        for (const other of tabs) if (other !== tab) other.queue.push({ key, oldValue, newValue: value });
      };
      const storage = {
        getItem: (k) => store.get(k) ?? null,
        setItem: (k, v) => write(k, String(v)),
        removeItem: (k) => write(k, null),
      };
      const env = {
        get storage() { if (blocked) throw new Error('SecurityError'); return storage; },
        on(type, cb) { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(cb); },
      };
      tab.year = build(env);
      for (const type of ['chapter', 'tick', 'done', 'sync']) {
        tab.year.addEventListener(type, ({ detail }) => tab.log.push([type, detail ? progress(detail) : null, tab.walking]));
      }
      tabs.add(tab);
      return tab;
    },
  };
  return profile;
}

/** Steps walked in the whole year: August 0..4, September 4..7, October 7..10. */
function progress(state) {
  if (!state) return 0;
  return (state.month === 3 ? 7 : state.month === 2 ? 4 : 0) + state.ticks;
}

function storedProgress(profile) {
  return progress(profile.reload().state);
}

/** Walk the next step of the tab's chapter with positions inside its place. Returns true when a step was taken. */
function walkStep(tab) {
  const year = tab.year;
  const state = year.state;
  if (!state) return false;
  const at = (fields) => year.sample({ x: 0, z: 0, onFoot: true, nowMs: (tab.now += 10_000), ...fields });
  const before = year.state;
  tab.walking = true;
  try {
    if (state.month === 3) {
      if (state.ticks === 2) { at({ inside: true, outside: false }); year.finishAtN(); }
      else { at({ inside: false, outside: true }); at({ inside: true, outside: false }); }
    } else if (state.month === 2) {
      if (state.ticks === 0) year.beginBell(10_000, tab.now);
      if (state.ticks === 2) at({ inside: true, outside: false, dawn: true });
      else { at({ inside: false, outside: true }); at({ inside: true, outside: false }); }
    } else if (state.ticks === 3) {
      at({ inside: true, outside: false, sunset: true });
    } else {
      at({ inside: false, outside: true });
      at({ inside: true, outside: false });
    }
  } finally {
    tab.walking = false;
  }
  return year.state !== before;
}

const types = (tab) => tab.log.map(([type]) => type);
const ceremonies = (tab) => tab.log.filter(([type]) => type === 'tick' || type === 'done');

function startAugust(profile, steps = 0) {
  const a = profile.open();
  a.year.start(hall, college);
  for (let i = 0; i < steps; i++) assert.ok(walkStep(a));
  return a;
}

// ---------------------------------------------------------------------------------------------------------------
// #194 as reported: the tab opened earlier writes its older step over the newer one of the other tab.

test('#194 August: a tab that was opened earlier does not set the chapter back when it walks its next step', () => {
  const profile = createProfile();
  const a = startAugust(profile, 1);
  const b = profile.open();
  assert.equal(b.year.state.ticks, 1);
  b.year.resume();
  assert.ok(walkStep(a));
  assert.ok(walkStep(a));
  assert.equal(profile.json(AUG).ticks, 3);
  walkStep(b); // B walks step two, which A already walked, before it hears of A
  assert.equal(profile.json(AUG).ticks, 3, 'the stored step went back');
  assert.equal(profile.reload().state.ticks, 3);
  assert.equal(b.year.state.ticks, 3, 'B shows the real step');
});

test('#194 September: a tab that was opened earlier does not set the chapter back', () => {
  const profile = createProfile({ [AUG]: augustDone });
  const a = profile.open();
  a.year.startSeptember();
  const b = profile.open();
  assert.equal(b.year.state.month, 2);
  b.year.resume();
  assert.ok(walkStep(a));
  assert.ok(walkStep(a));
  assert.equal(profile.json(SEP).ticks, 2);
  walkStep(b); // B walks the first step, which A already walked
  assert.equal(profile.json(SEP).ticks, 2, 'the stored step went back');
  assert.equal(profile.reload().state.ticks, 2);
  assert.equal(b.year.state.ticks, 2);
});

test('#194 October: a tab that was opened earlier does not set a finished chapter back', () => {
  const profile = createProfile({ [AUG]: augustDone, [SEP]: septemberDone });
  const a = profile.open();
  a.year.startOctober();
  assert.ok(walkStep(a));
  const b = profile.open();
  b.year.resume();
  assert.ok(walkStep(a));
  assert.ok(walkStep(a));
  const done = profile.json(OCT);
  assert.equal(done.ticks, 3);
  walkStep(b);
  assert.deepEqual(profile.json(OCT), done, 'the finished chapter went back');
  assert.deepEqual(profile.reload().state, a.year.state);
});

// ---------------------------------------------------------------------------------------------------------------

test('a chapter finished in tab A reaches tab B mid-chapter as a sync, and B ends as after a reload', () => {
  const profile = createProfile();
  const a = startAugust(profile, 1);
  const b = profile.open();
  b.year.resume();
  assert.ok(walkStep(b));
  profile.deliverAll();
  assert.equal(a.year.state.ticks, 2);
  assert.ok(walkStep(a));
  assert.ok(walkStep(a));
  assert.equal(a.year.state.ticks, 4);
  assert.deepEqual(ceremonies(a).at(-1), ['done', 4, true]);
  profile.deliverAll();
  assert.deepEqual(b.year.state, a.year.state);
  assert.deepEqual(b.year.state, profile.reload().state);
  assert.equal(b.year.persistent, true);
  // B heard steps 3 and 4 without a say line or a completion card of its own.
  assert.deepEqual(ceremonies(b).map(([type, step]) => [type, step]), [['tick', 2]]);
  assert.ok(types(b).includes('sync'));
  // Nothing more to walk in B; it writes nothing.
  const before = profile.raw(AUG);
  assert.equal(walkStep(b), false);
  assert.equal(profile.raw(AUG), before);
  // B can start September as after a reload.
  b.year.startSeptember();
  assert.equal(b.year.state.month, 2);
  assert.equal(profile.json(SEP).augustDate, a.year.state.doneDate);
});

test('both tabs walk the same step before either hears: one step, not two, and none skipped', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 7, 20, 12).getTime() });
  const profile = createProfile();
  const a = startAugust(profile, 1);
  const b = profile.open();
  b.year.resume();
  assert.ok(walkStep(a));
  assert.ok(walkStep(b));
  assert.equal(profile.json(AUG).ticks, 2);
  assert.equal(b.year.state.ticks, 2);
  // Each tab walked step two itself, so each had its own say line.
  assert.deepEqual(ceremonies(b).at(-1), ['tick', 2, true]);
  profile.deliverAll();
  assert.equal(a.year.state.ticks, 2);
  assert.ok(walkStep(a));
  assert.equal(profile.json(AUG).ticks, 3);
  profile.deliverAll();
  assert.equal(b.year.state.ticks, 3);
  // The last step on two days: the date first written is kept.
  assert.ok(walkStep(a));
  t.mock.timers.setTime(new Date(2026, 7, 21, 12).getTime());
  assert.ok(walkStep(b));
  assert.equal(profile.json(AUG).doneDate, '2026-08-20');
  assert.equal(b.year.state.doneDate, '2026-08-20');
  assert.deepEqual(ceremonies(b).slice(-2), [['tick', 4, true], ['done', 4, true]]);
  profile.deliverAll();
  assert.deepEqual(a.year.state, b.year.state);
});

test('events that arrive late, in the other order and twice leave the tab at the stored state, without a ceremony', () => {
  const profile = createProfile({ [AUG]: { hall, college, ticks: 3, doneDate: null } });
  const a = profile.open();
  const b = profile.open();
  a.year.resume();
  b.year.resume();
  assert.ok(walkStep(a)); // August done
  a.year.startSeptember();
  assert.ok(walkStep(a));
  assert.ok(walkStep(a));
  assert.equal(b.queue.length, 4);
  b.log.length = 0;
  profile.deliverAll({ reverse: true, twice: true });
  assert.deepEqual(b.year.state, a.year.state);
  assert.deepEqual(b.year.state, profile.reload().state);
  assert.deepEqual(ceremonies(b), []);
  // Late: A walks again, B walks before its event arrives (the same step), then the event comes twice.
  assert.ok(walkStep(a));
  assert.equal(profile.json(SEP).ticks, 3);
  b.year.resume();
  walkStep(b);
  assert.equal(profile.json(SEP).ticks, 3);
  profile.deliverAll({ twice: true });
  assert.deepEqual(b.year.state, a.year.state);
  assert.equal(b.year.state.doneDate, profile.json(SEP).doneDate);
});

test('the year started over in one tab: the other tab drops its copy and does not write it back', () => {
  const profile = createProfile({ [AUG]: augustDone, [SEP]: { ...septemberDone, ticks: 1, doneDate: null } });
  const a = profile.open();
  const b = profile.open();
  b.year.resume();
  a.year.reset();
  assert.deepEqual(KEYS.map(profile.raw), [null, null, null]);
  profile.deliverAll({ reverse: true });
  assert.equal(b.year.state, null);
  assert.deepEqual(types(b).slice(-1), ['sync']);
  assert.equal(walkStep(b), false);
  assert.deepEqual(KEYS.map(profile.raw), [null, null, null]);
  assert.equal(profile.reload().state, null);
});

test('the year started over in a tab the other never heard: its next step drops its copy instead of reviving it', () => {
  const profile = createProfile({ [AUG]: augustDone, [SEP]: { ...septemberDone, ticks: 1, doneDate: null } });
  const a = profile.open();
  const b = profile.open();
  b.year.resume();
  a.year.reset();
  b.queue.length = 0; // never heard
  walkStep(b);
  assert.deepEqual(KEYS.map(profile.raw), [null, null, null]);
  assert.equal(b.year.state, null);
  assert.deepEqual(ceremonies(b), []);
});

test('back from the back/forward cache: a tab takes in what changed while it was frozen', () => {
  const profile = createProfile();
  const a = startAugust(profile, 1);
  const b = profile.open();
  b.year.resume();
  assert.ok(walkStep(a));
  assert.ok(walkStep(a));
  b.pageshow();
  assert.equal(b.year.state.ticks, 3);
  a.year.reset();
  b.pageshow();
  assert.equal(b.year.state, null);
  assert.equal(profile.raw(AUG), null);
});

test('a different run in the store is not merged: the newest deliberate start wins', () => {
  const profile = createProfile();
  const a = startAugust(profile, 2);
  const b = profile.open();
  b.year.reset(); // B starts the year over and moves into another hall
  b.year.start('nye', 'business');
  assert.deepEqual(profile.json(AUG), { hall: 'nye', college: 'business', ticks: 0, doneDate: null });
  // A walks before it hears: it does not write its old run over B's new one.
  walkStep(a);
  assert.equal(profile.json(AUG).hall, 'nye');
  assert.equal(profile.json(AUG).ticks, 0);
  assert.equal(a.year.state.hall, 'nye');
  assert.deepEqual(ceremonies(a).map(([type, step]) => [type, step]), [['tick', 1], ['tick', 2]]);
  // A no longer plays a chapter until the player continues the new one.
  assert.equal(walkStep(a), false);
  profile.deliverAll();
  assert.deepEqual(a.year.state, b.year.state);
  // A tab that heard of the other run takes it over too.
  const c = profile.open();
  assert.ok(walkStep((b.year.resume(), b)));
  profile.deliverAll();
  assert.equal(c.year.state.ticks, 1);
  assert.equal(c.year.state.hall, 'nye');
});

test('known limit: a restart with the same hall and college that a tab never heard of is the same run to it', () => {
  // There is no run id in the save; the same hall and college with fewer steps look like an older write of the
  // same run. A tab that heard the removal (storage or pageshow) is not affected (see above).
  const profile = createProfile();
  const a = startAugust(profile, 2);
  const b = profile.open();
  b.year.reset();
  b.year.start(hall, college);
  walkStep(a);
  assert.equal(profile.json(AUG).ticks, 3);
});

test('damaged JSON in the store: a new tab starts empty as today, a playing tab keeps its state and writes it', () => {
  const profile = createProfile({ [AUG]: '{"hall":"argenta",', [SEP]: 'not json' });
  const fresh = profile.open();
  assert.equal(fresh.year.state, null);
  assert.equal(fresh.year.persistent, true);
  const a = startAugust(profile, 1);
  profile.put(AUG, '{oops');
  a.fire('storage', { key: AUG });
  assert.equal(a.year.state.ticks, 1);
  assert.ok(walkStep(a));
  assert.equal(profile.json(AUG).ticks, 2);
  profile.deliverAll();
  assert.equal(fresh.year.state.ticks, 2);
});

test('blocked or full storage still plays in memory, persistent false', () => {
  const profile = createProfile({ [AUG]: augustDone });
  const blocked = profile.open({ blocked: true });
  assert.equal(blocked.year.state, null);
  assert.equal(blocked.year.persistent, false);
  blocked.year.start(hall, college);
  for (let i = 0; i < 4; i++) assert.ok(walkStep(blocked));
  assert.equal(blocked.year.state.ticks, 4);
  assert.equal(blocked.year.persistent, false);
  assert.deepEqual(profile.json(AUG), augustDone);

  const full = profile.open({ full: true });
  full.year.startSeptember();
  assert.equal(full.year.state.month, 2);
  assert.equal(full.year.persistent, false);
  assert.ok(walkStep(full));
  assert.equal(full.year.state.ticks, 1);
  assert.equal(full.year.persistent, false);
  assert.equal(profile.raw(SEP), null);
});

test('September and October follow the August and September they depend on when those change under them', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 8, 1, 12).getTime() });
  const profile = createProfile({ [AUG]: { hall, college, ticks: 3, doneDate: null } });
  const a = profile.open();
  const b = profile.open();
  a.year.resume();
  assert.ok(walkStep(a));
  a.year.startSeptember();
  // September's event first, then August's: B takes September in once it has the August it belongs to.
  profile.deliverAll({ reverse: true });
  assert.equal(b.year.state.month, 2);
  assert.deepEqual(b.year.state, a.year.state);
  // Through September into October in A; B hears it all at once.
  for (let i = 0; i < 3; i++) assert.ok(walkStep(a));
  a.year.startOctober();
  assert.ok(walkStep(a));
  profile.deliverAll({ reverse: true, twice: true });
  assert.deepEqual(b.year.state, a.year.state);
  assert.equal(b.year.state.month, 3);
  // A starts over and walks a new August on another day; B's September and October no longer belong to it.
  a.year.reset();
  t.mock.timers.setTime(new Date(2026, 8, 2, 12).getTime());
  a.year.start(hall, college);
  for (let i = 0; i < 4; i++) assert.ok(walkStep(a));
  profile.deliverAll({ reverse: true });
  assert.deepEqual(b.year.state, a.year.state);
  assert.deepEqual(b.year.state, profile.reload().state);
  assert.equal(profile.raw(SEP), null);
  assert.equal(profile.raw(OCT), null);
  assert.deepEqual(ceremonies(b), []);
});

test('the saved shape of each chapter is what the live code writes and reads', () => {
  const profile = createProfile();
  const a = startAugust(profile, 4);
  a.year.startSeptember();
  for (let i = 0; i < 3; i++) walkStep(a);
  a.year.startOctober();
  walkStep(a);
  const keys = (key) => Object.keys(profile.json(key)).sort();
  assert.deepEqual(keys(AUG), ['college', 'doneDate', 'hall', 'ticks']);
  assert.deepEqual(keys(SEP), ['augustDate', 'college', 'doneDate', 'hall', 'month', 'ticks']);
  assert.deepEqual(keys(OCT), ['augustDate', 'college', 'doneDate', 'hall', 'month', 'septemberDate', 'ticks']);
  assert.deepEqual([...profile.store.keys()].sort(), [...KEYS].sort());
});

// ---------------------------------------------------------------------------------------------------------------
// Two or three tabs walking, saving, hearing, closing and opening in a random order with a fixed seed.

function mulberry32(seed) {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const HALLS = ['argenta', 'nye', 'canada', 'peavine'];

function continueYear(tab, hallId) {
  const state = tab.year.state;
  if (!state) tab.year.start(hallId, college);
  else if (state.month === 2 && state.ticks === 3) tab.year.startOctober();
  else if (state.month !== 2 && state.month !== 3 && state.ticks === 4) tab.year.startSeptember();
  else tab.year.resume();
}

for (const seed of [194, 2026, 7]) {
  test(`random tabs (seed ${seed}): the stored step never goes down and never passes the steps really walked`, () => {
    const random = mulberry32(seed);
    const pick = (list) => list[Math.floor(random() * list.length)];
    const profile = createProfile();
    const all = [profile.open(), profile.open()];
    // Each finished year is started over in another hall by one tab: a new run, counted from zero again.
    let year = 0;
    let walked = 0;
    let stored = 0;
    const stats = { steps: 0, delivered: 0, twice: 0, pageshow: 0, closed: 0, opened: 0, resets: 0, years: 0 };
    const current = (state) => !!state && state.hall === HALLS[year % HALLS.length];
    for (let round = 0; round < 600; round++) {
      const tabs = [...profile.tabs];
      const tab = pick(tabs);
      const roll = random();
      if (roll < 0.3) {
        const before = tab.year.state;
        if (walkStep(tab)) {
          const after = tab.year.state;
          stats.steps++;
          if (current(before) && current(after) && progress(after) > progress(before)) walked = Math.max(walked, progress(before) + 1);
        }
      } else if (roll < 0.45) {
        continueYear(tab, HALLS[year % HALLS.length]);
      } else if (roll < 0.7) {
        if (tab.queue.length) { tab.deliver(Math.floor(random() * tab.queue.length)); stats.delivered++; }
      } else if (roll < 0.75) {
        const event = tab.queue[0];
        if (event) { tab.fire('storage', event); tab.deliver(0); stats.twice++; }
      } else if (roll < 0.78) {
        tab.pageshow();
        stats.pageshow++;
      } else if (roll < 0.84) {
        if (tabs.length > 1) { tab.close(); stats.closed++; }
      } else if (roll < 0.9) {
        if (tabs.length < 3) { all.push(profile.open()); stats.opened++; }
      } else if (stored === 10) {
        tab.year.reset();
        stats.resets++;
        stats.years++;
        year++;
        walked = 0;
        stored = 0;
      }
      const now = storedProgress(profile);
      assert.ok(now >= stored, `round ${round}: the stored step went down from ${stored} to ${now}`);
      assert.ok(now <= walked, `round ${round}: the store holds ${now} steps but only ${walked} were walked`);
      if (now > 0) assert.ok(current(profile.reload().state), `round ${round}: the store holds an old run`);
      for (const other of profile.tabs) {
        if (current(other.year.state)) assert.ok(progress(other.year.state) <= walked, `round ${round}: ${other.name} shows a step nobody walked`);
      }
      stored = now;
    }
    profile.deliverAll();
    const reload = profile.reload().state;
    for (const tab of profile.tabs) assert.deepEqual(tab.year.state, reload, `${tab.name} did not end at the stored state`);
    // A say line or a completion card only ever came from a step walked in that tab.
    for (const tab of all) {
      for (const [type, , walking] of tab.log) if (type === 'tick' || type === 'done') assert.ok(walking, `${tab.name}: ${type} without a step`);
    }
    const syncs = all.reduce((n, tab) => n + types(tab).filter((type) => type === 'sync').length, 0);
    assert.ok(stats.years >= 1 && syncs >= 20, `too little happened: ${JSON.stringify({ ...stats, syncs })}`);
  });
}

test('late-delivered storage removal or clear after same-hall/college restart drops the old run, clears active chapters, and never rewrites the fresh run', () => {
  // 1. August FIFO: A resets and starts again with the same hall & college before B processes its storage queue.
  const profile = createProfile();
  const a = startAugust(profile, 2);
  const b = profile.open();
  b.year.resume();
  b.log.length = 0;
  a.year.reset();
  a.year.start(hall, college);
  assert.equal(profile.json(AUG).ticks, 0);
  // B's queue has [remove(ticks:2 -> null), set(null -> ticks:0)] while live storage already holds ticks:0.
  profile.deliverAll();
  assert.equal(profile.json(AUG).ticks, 0, 'store stays at fresh restart step 0');
  assert.equal(a.year.state.ticks, 0, 'tab A is not pulled back to step 2');
  assert.equal(b.year.state.ticks, 0, 'tab B drops old step 2 and adopts step 0');
  assert.ok(b.log.some(([type, detail]) => type === 'sync' && detail === null), 'emits null sync so runtimes tear down the pre-reset chapter');
  assert.equal(walkStep(b), false, 'tab B stopped playing the pre-reset run');
  b.year.resume();
  assert.equal(walkStep(b), true, 'tab B can resume and walk the fresh run');

  // 2. Same-day September FIFO + reverse-key [remove SEP, remove AUG]: A resets, replays August, and restarts September.
  for (const reverseKeys of [false, true]) {
    const p2 = createProfile({ [AUG]: augustDone, [SEP]: { ...septemberDone, ticks: 1, doneDate: null } });
    const a2 = p2.open();
    const b2 = p2.open();
    b2.year.resume();
    b2.log.length = 0;
    a2.year.reset();
    p2.put(AUG, augustDone);
    a2.year.takeIn();
    a2.year.startSeptember();
    assert.equal(p2.json(SEP).ticks, 0);
    if (reverseKeys) {
      // Deliver SEP removal before AUG removal, then the remaining events.
      const sepRemove = b2.queue.findIndex((e) => e.key === SEP && e.newValue === null);
      assert.ok(sepRemove >= 0);
      b2.deliver(sepRemove);
    }
    p2.deliverAll();
    assert.equal(p2.json(SEP).ticks, 0, `September restart stays at step 0 (reverseKeys=${reverseKeys})`);
    assert.equal(b2.year.state.month, 2);
    assert.equal(b2.year.state.ticks, 0);
    assert.ok(b2.log.some(([type, detail]) => type === 'sync' && (detail === null || detail.month !== 2)), 'emits chapter-clearing sync before adopting restarted September');
    assert.equal(walkStep(b2), false);
    b2.year.resume();
    assert.equal(walkStep(b2), true);
  }

  // 3. Same-day October FIFO: A resets, replays August & September, and restarts October.
  {
    const p3 = createProfile({ [AUG]: augustDone, [SEP]: septemberDone, [OCT]: { ...octoberDone, ticks: 1, doneDate: null } });
    const a3 = p3.open();
    const b3 = p3.open();
    b3.year.resume();
    b3.log.length = 0;
    a3.year.reset();
    p3.put(AUG, augustDone);
    p3.put(SEP, septemberDone);
    a3.year.takeIn();
    a3.year.startOctober();
    assert.equal(p3.json(OCT).ticks, 0);
    p3.deliverAll();
    assert.equal(p3.json(OCT).ticks, 0, 'October restart stays at step 0');
    assert.equal(b3.year.state.month, 3);
    assert.equal(b3.year.state.ticks, 0);
    assert.ok(b3.log.some(([type, detail]) => type === 'sync' && detail === null), 'emits null sync before adopting restarted October');
    assert.equal(walkStep(b3), false);
    b3.year.resume();
    assert.equal(walkStep(b3), true);
  }

  // 4. localStorage.clear() (key === null) + same-day September and October restart: never rewrites live step 0 back to 1.
  for (const month of [2, 3]) {
    const seed = month === 2
      ? { [AUG]: augustDone, [SEP]: { ...septemberDone, ticks: 1, doneDate: null } }
      : { [AUG]: augustDone, [SEP]: septemberDone, [OCT]: { ...octoberDone, ticks: 1, doneDate: null } };
    const pc = createProfile(seed);
    const bc = pc.open();
    bc.year.resume();
    bc.log.length = 0;
    pc.store.clear();
    pc.put(AUG, augustDone);
    if (month === 2) {
      pc.put(SEP, { ...septemberDone, ticks: 0, doneDate: null });
    } else {
      pc.put(SEP, septemberDone);
      pc.put(OCT, { ...octoberDone, ticks: 0, doneDate: null });
    }
    bc.fire('storage', { key: null, oldValue: null, newValue: null });
    const key = month === 2 ? SEP : OCT;
    assert.equal(pc.json(key).ticks, 0, `clear() does not overwrite restarted month ${month} back to 1`);
    assert.equal(bc.year.state.month, month);
    assert.equal(bc.year.state.ticks, 0);
    assert.ok(bc.log.some(([type, detail]) => type === 'sync' && detail === null), `clear() emits null sync for month ${month}`);
    assert.equal(walkStep(bc), false);
  }
});

test('a tab recovering from QuotaExceededError via storage sync restores persistent and follows later resets', () => {
  const profile = createProfile();
  const a = startAugust(profile, 1);
  const b = profile.open({ full: true });
  b.year.resume();
  assert.ok(walkStep(b)); // write fails: b.persistent becomes false
  assert.equal(b.year.persistent, false);
  assert.ok(walkStep(a));
  assert.ok(walkStep(a)); // a reaches ticks: 3 in storage
  profile.deliverAll();
  assert.equal(b.year.state.ticks, 3);
  assert.equal(b.year.persistent, true, 'adopt() restores persistent after reading storage');
  a.year.reset();
  profile.deliverAll();
  assert.equal(b.year.state, null, 'recovered tab follows subsequent reset');
});

test('unheard reset in September and October emits exactly one sync event', () => {
  // September
  {
    const profile = createProfile({ [AUG]: augustDone, [SEP]: { ...septemberDone, ticks: 1, doneDate: null } });
    const a = profile.open();
    const b = profile.open();
    b.year.resume();
    a.year.reset();
    b.queue.length = 0;
    b.log.length = 0;
    walkStep(b);
    assert.equal(b.year.state, null);
    assert.deepEqual(types(b), ['sync'], 'September emits a single sync on unheard reset');
  }
  // October
  {
    const profile = createProfile({ [AUG]: augustDone, [SEP]: septemberDone, [OCT]: { ...octoberDone, ticks: 1, doneDate: null } });
    const a = profile.open();
    const b = profile.open();
    b.year.resume();
    a.year.reset();
    b.queue.length = 0;
    b.log.length = 0;
    walkStep(b);
    assert.equal(b.year.state, null);
    assert.deepEqual(types(b), ['sync'], 'October emits a single sync on unheard reset');
  }
});

test('frame-loop runtimes survive unheard reset/replacement without throwing and September skips facePatrol on sync', () => {
  // 1. September sync from ticks:1 -> ticks:3 (finished by another tab) must NOT call facePatrol()
  {
    const profile = createProfile({ [AUG]: augustDone, [SEP]: { ...septemberDone, ticks: 1, doneDate: null } });
    const a = profile.open();
    const b = profile.open();
    a.year.resume();
    b.year.resume();
    assert.ok(walkStep(a));
    assert.ok(walkStep(a)); // A finishes September (ticks: 3)
    b.queue.length = 0;
    let patrolCalls = 0, drawCalls = 0;
    const engine = { player: { x: 0, z: 0, mode: 'walk', speed: 0, grounded: true }, ctx: { renoNow: () => new Date() } };
    const api = { getAtmosphere: () => ({ sunDir: { x: 1 }, sunElevationDeg: 0, hours: 6 }) };
    const chapter = {
      measure: () => ({ inside: false, outside: true, distance: 10 }),
      draw: () => { drawCalls++; },
      facePatrol: () => { patrolCalls++; },
    };
    // Prime sawOutside in B, then walk inside so B's sample() tries to advance 1 -> 2 and adopts A's ticks: 3
    let last = updateSeptember(engine, api, b.year, chapter, null, false, -Infinity);
    chapter.measure = () => ({ inside: true, outside: false, distance: 0 });
    updateSeptember(engine, api, b.year, chapter, null, false, last - 200);
    assert.equal(b.year.state.ticks, 3);
    assert.equal(patrolCalls, 0, 'facePatrol must not turn camera for a step another tab finished');
    assert.ok(drawCalls >= 1);
  }

  // 2. Unheard reset inside updateSeptember does not throw or draw disposed chapter
  {
    const profile = createProfile({ [AUG]: augustDone, [SEP]: { ...septemberDone, ticks: 1, doneDate: null } });
    const a = profile.open();
    const b = profile.open();
    b.year.resume();
    const engine = { player: { x: 0, z: 0, mode: 'walk', speed: 0, grounded: true }, ctx: { renoNow: () => new Date() } };
    const api = { getAtmosphere: () => null };
    let drawsAfterReset = 0, resetDone = false;
    const chapter = {
      measure: () => ({ inside: false, outside: true, distance: 10 }),
      draw: () => { if (resetDone) drawsAfterReset++; },
      facePatrol: () => { assert.fail('facePatrol on reset'); },
    };
    const last = updateSeptember(engine, api, b.year, chapter, null, false, -Infinity);
    a.year.reset();
    b.queue.length = 0;
    resetDone = true;
    chapter.measure = () => ({ inside: true, outside: false, distance: 0 });
    assert.doesNotThrow(() => updateSeptember(engine, api, b.year, chapter, null, false, last - 200));
    assert.equal(b.year.state, null);
    assert.equal(drawsAfterReset, 0, 'does not draw disposed September chapter after reset');
  }

  // 3. Unheard reset inside updateOctober does not throw or draw disposed chapter
  {
    const profile = createProfile({ [AUG]: augustDone, [SEP]: septemberDone, [OCT]: { ...octoberDone, ticks: 1, doneDate: null } });
    const a = profile.open();
    const b = profile.open();
    b.year.resume();
    const engine = { playing: true, player: { x: 0, z: 0, mode: 'walk', speed: 0, grounded: true } };
    let drawsAfterReset = 0, resetDone = false;
    const chapter = {
      measure: () => ({ inside: false, outside: true, distance: 10 }),
      draw: () => { if (resetDone) drawsAfterReset++; },
    };
    const last = updateOctober(engine, b.year, chapter, null, false, -Infinity, 0.016);
    a.year.reset();
    b.queue.length = 0;
    resetDone = true;
    chapter.measure = () => ({ inside: true, outside: false, distance: 0 });
    assert.doesNotThrow(() => updateOctober(engine, b.year, chapter, null, false, last - 200, 0.016));
    assert.equal(b.year.state, null);
    assert.equal(drawsAfterReset, 0, 'does not draw disposed October chapter after reset');
  }
});

test('startSeptember and startOctober resume an already-started chapter and never enter free walk after a reset', () => {
  // 1. Tab A started a new run already in September; Tab B clicks Start September -> enters that September
  const profile = createProfile({ [AUG]: augustDone });
  const a = profile.open();
  const b = profile.open();
  a.year.reset();
  profile.put(AUG, { hall: 'nye', college: 'business', ticks: 4, doneDate: '2026-08-21' });
  a.year.takeIn();
  a.year.startSeptember();
  assert.ok(walkStep(a));
  b.queue.length = 0;
  b.log.length = 0;
  let started = 0;
  const actions = septemberActions({ player: { x: 0, z: 0, mode: 'walk', grounded: true }, ctx: { renoNow: () => new Date() } }, {}, b.year, () => null, () => false, () => { started++; });
  actions.start();
  assert.equal(b.year.state.month, 2);
  assert.equal(b.year.state.hall, 'nye');
  assert.equal(b.year.state.ticks, 1);
  assert.ok(types(b).includes('chapter'), 'emitted chapter for synced September');
  assert.equal(started, 1);

  // 2. Tab A reset the year; Tab B clicks Start September -> does not call start() (no free-walk drop)
  started = 0;
  const p2 = createProfile({ [AUG]: augustDone });
  const x = p2.open();
  const y = p2.open();
  x.year.reset();
  y.queue.length = 0;
  const actions2 = septemberActions({ player: { x: 0, z: 0, mode: 'walk', grounded: true }, ctx: { renoNow: () => new Date() } }, {}, y.year, () => null, () => false, () => { started++; });
  actions2.start();
  assert.equal(y.year.state, null);
  assert.equal(started, 0, 'must not dismiss doors into free walk after reset');

  // 3. startOctober when another tab already started October -> resumes it cleanly
  const p3 = createProfile({ [AUG]: augustDone, [SEP]: septemberDone });
  const oa = p3.open();
  const ob = p3.open();
  oa.year.startOctober();
  assert.ok(walkStep(oa));
  ob.queue.length = 0;
  ob.log.length = 0;
  ob.year.startOctober();
  assert.equal(ob.year.state.month, 3);
  assert.equal(ob.year.state.ticks, 1);
  assert.ok(types(ob).includes('chapter'), 'emitted chapter for synced October');

  // 4. septemberActions.start() on Continue: September when Tab A moved on to October -> calls start() for October
  {
    const p4 = createProfile({ [AUG]: augustDone, [SEP]: { ...septemberDone, ticks: 1, doneDate: null } });
    const sA = p4.open();
    const sB = p4.open();
    sA.year.resume();
    assert.ok(walkStep(sA));
    assert.ok(walkStep(sA));
    sA.year.startOctober();
    sB.queue.length = 0;
    sB.log.length = 0;
    let started4 = 0;
    const act4 = septemberActions({ player: { x: 0, z: 0, mode: 'walk', grounded: true }, ctx: { renoNow: () => new Date() } }, {}, sB.year, () => null, () => false, () => { started4++; });
    act4.start();
    assert.equal(sB.year.state.month, 3);
    assert.ok(types(sB).includes('chapter'), 'resumed October chapter');
    assert.equal(started4, 1, 'calls start() so title screen is not stuck over October');
  }

  // 5. octoberActions.start() on Continue: October when Tab A restarted into August -> calls start(); on empty reset -> does not call start()
  {
    const p5 = createProfile({ [AUG]: augustDone, [SEP]: septemberDone, [OCT]: { ...octoberDone, ticks: 1, doneDate: null } });
    const oA = p5.open();
    const oB = p5.open();
    oA.year.reset();
    oA.year.start('nye', 'business');
    oB.queue.length = 0;
    oB.log.length = 0;
    let started5 = 0;
    const act5 = octoberActions({ player: { x: 0, z: 0, mode: 'walk', grounded: true }, ctx: {} }, oB.year, () => null, () => false, () => { started5++; }, {});
    act5.start();
    assert.equal(oB.year.state.hall, 'nye');
    assert.equal(oB.year.state.month, undefined);
    assert.ok(types(oB).includes('chapter'), 'resumed August chapter');
    assert.equal(started5, 1, 'calls start() so title screen is not stuck over restarted August');

    const p6 = createProfile({ [AUG]: augustDone, [SEP]: septemberDone, [OCT]: { ...octoberDone, ticks: 1, doneDate: null } });
    const rA = p6.open();
    const rB = p6.open();
    rA.year.reset();
    rB.queue.length = 0;
    let started6 = 0;
    const act6 = octoberActions({ player: { x: 0, z: 0, mode: 'walk', grounded: true }, ctx: {} }, rB.year, () => null, () => false, () => { started6++; }, {});
    act6.start();
    assert.equal(rB.year.state, null);
    assert.equal(started6, 0, 'does not drop into free walk when October was reset to empty');
  }
});
