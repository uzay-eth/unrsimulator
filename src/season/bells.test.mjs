// Unit tests for src/season/bells.js (docs/designs/santa-sleigh.md, section 10).
// Uses stand-in AudioContext, window, and document objects — no real audio hardware.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createBells } from './bells.js';
import { SANTA_BELLS_R } from '../../shared/season.js';

function makeEventTarget() {
  const map = new Map();
  const added = [];
  const removed = [];
  return {
    addEventListener(type, fn, opts) {
      const cap = typeof opts === 'boolean' ? opts : Boolean(opts && opts.capture);
      if (!map.has(type)) map.set(type, []);
      map.get(type).push({ fn, cap });
      added.push({ type, fn, cap });
    },
    removeEventListener(type, fn, opts) {
      const cap = typeof opts === 'boolean' ? opts : Boolean(opts && opts.capture);
      const list = map.get(type);
      if (list) {
        map.set(type, list.filter((e) => !(e.fn === fn && e.cap === cap)));
      }
      removed.push({ type, fn, cap });
    },
    emit(type, event = {}) {
      const list = [...(map.get(type) || [])];
      for (const { fn } of list) fn(event);
    },
    listenerCount(type) {
      if (type !== undefined) return (map.get(type) || []).length;
      let total = 0;
      for (const list of map.values()) total += list.length;
      return total;
    },
    added,
    removed,
  };
}

function makeFakeAudioEnv({
  initialState = 'running',
  resumeBehavior = 'resolve',
  closeBehavior = 'resolve',
} = {}) {
  const contexts = [];
  const pendingResumes = [];

  class FakeAudioParam {
    constructor(initial = 0) {
      this.value = initial;
      this.calls = [];
    }
    setValueAtTime(val, time) {
      this.value = val;
      this.calls.push({ op: 'setValueAtTime', val, time });
    }
    linearRampToValueAtTime(val, time) {
      this.value = val;
      this.calls.push({ op: 'linearRampToValueAtTime', val, time });
    }
    exponentialRampToValueAtTime(val, time) {
      this.value = val;
      this.calls.push({ op: 'exponentialRampToValueAtTime', val, time });
    }
    cancelScheduledValues(time) {
      this.calls.push({ op: 'cancelScheduledValues', time });
    }
  }

  class FakeAudioContext {
    constructor() {
      this.state = initialState;
      this.currentTime = 0;
      this.destination = { kind: 'destination' };
      this.oscillators = [];
      this.gains = [];
      this.calls = [];
      contexts.push(this);
    }
    createOscillator() {
      const osc = {
        type: 'sine',
        frequency: { value: 440 },
        connectedTo: [],
        starts: [],
        stops: [],
        connect(dest) {
          this.connectedTo.push(dest);
          return dest;
        },
        start(t) {
          this.starts.push(t);
        },
        stop(t) {
          this.stops.push(t);
        },
      };
      this.oscillators.push(osc);
      this.calls.push({ op: 'createOscillator', time: this.currentTime });
      return osc;
    }
    createGain() {
      const node = {
        gain: new FakeAudioParam(1),
        connectedTo: [],
        connect(dest) {
          this.connectedTo.push(dest);
          return dest;
        },
      };
      this.gains.push(node);
      this.calls.push({ op: 'createGain', time: this.currentTime });
      return node;
    }
    resume() {
      this.calls.push({ op: 'resume', time: this.currentTime });
      if (resumeBehavior === 'throw') {
        throw new Error('resume sync failure');
      }
      if (resumeBehavior === 'reject') {
        return Promise.reject(new Error('resume rejected'));
      }
      if (resumeBehavior === 'hold') {
        return new Promise((resolve, reject) => {
          pendingResumes.push({
            ctx: this,
            resolve: () => {
              this.state = 'running';
              resolve();
            },
            reject,
          });
        });
      }
      this.state = 'running';
      return Promise.resolve();
    }
    close() {
      this.calls.push({ op: 'close', time: this.currentTime });
      this.state = 'closed';
      if (closeBehavior === 'throw') {
        throw new Error('close sync failure');
      }
      if (closeBehavior === 'reject') {
        return Promise.reject(new Error('close rejected'));
      }
      return Promise.resolve();
    }
  }

  return { AudioCtor: FakeAudioContext, contexts, pendingResumes };
}

function makeDoc(visibilityState = 'visible') {
  const target = makeEventTarget();
  return Object.assign(target, { visibilityState });
}

function maxScheduledGain(gains) {
  let peak = 0;
  for (const g of gains) {
    for (const c of g.gain.calls) {
      if ((c.op === 'linearRampToValueAtTime' || c.op === 'exponentialRampToValueAtTime' || c.op === 'setValueAtTime') && c.val > peak) {
        peak = c.val;
      }
    }
  }
  return peak;
}

test('rule 1: AudioContext created and resume() called only inside trusted pointerdown/keydown/touchend gestures', () => {
  for (const gesture of ['pointerdown', 'keydown', 'touchend']) {
    const win = makeEventTarget();
    const doc = makeDoc('visible');
    const audio = makeFakeAudioEnv({ initialState: 'suspended' });
    const bells = createBells({ engine: { settings: {} }, doc, win, AudioCtor: audio.AudioCtor });

    // No context created at init or during update() before a gesture.
    assert.equal(audio.contexts.length, 0);
    bells.update(20);
    assert.equal(audio.contexts.length, 0);

    // Untrusted gesture events (isTrusted: false or missing) do nothing.
    win.emit(gesture, { isTrusted: false });
    win.emit(gesture, {});
    assert.equal(audio.contexts.length, 0);
    bells.update(20);
    assert.equal(audio.contexts.length, 0);

    // Trusted gesture creates the context and calls resume().
    win.emit(gesture, { isTrusted: true });
    assert.equal(audio.contexts.length, 1, `${gesture} should construct AudioContext`);
    const ctx = audio.contexts[0];
    assert.equal(ctx.calls.filter((c) => c.op === 'resume').length, 1, `${gesture} should call resume()`);

    // Now update() produces a jingle.
    bells.update(20);
    assert.ok(ctx.oscillators.length >= 2, `${gesture} unlocks jingle playback`);

    bells.dispose();
  }
});

test('rule 2: visibilitychange hidden and pagehide silence immediately; untrusted events may hide but never un-hide', () => {
  const win = makeEventTarget();
  const doc = makeDoc('visible');
  const audio = makeFakeAudioEnv({ initialState: 'running' });
  const bells = createBells({ engine: { settings: {} }, doc, win, AudioCtor: audio.AudioCtor });

  win.emit('pointerdown', { isTrusted: true });
  const ctx = audio.contexts[0];
  ctx.currentTime = 1.0;
  bells.update(10);
  const firstCount = ctx.oscillators.length;
  assert.ok(firstCount >= 2);

  // Untrusted visibilitychange to hidden IS allowed to hide and silence at once.
  ctx.currentTime = 1.05;
  doc.visibilityState = 'hidden';
  doc.emit('visibilitychange', { isTrusted: false });
  for (const g of ctx.gains) {
    assert.ok(g.gain.calls.some((c) => c.op === 'cancelScheduledValues'), 'scheduled values cancelled on hide');
    const last = g.gain.calls[g.gain.calls.length - 1];
    assert.equal(last.op, 'linearRampToValueAtTime');
    assert.equal(last.val, 0, 'gain ramped to silence on hide');
  }
  for (const o of ctx.oscillators) {
    assert.ok(o.stops.length >= 2, 'oscillator stopped early on hide');
  }

  // While hidden, advancing time and calling update() schedules nothing.
  ctx.currentTime = 5.0;
  bells.update(10);
  assert.equal(ctx.oscillators.length, firstCount);

  // Untrusted visibilitychange back to visible is ignored for un-hiding.
  doc.visibilityState = 'visible';
  doc.emit('visibilitychange', { isTrusted: false });
  ctx.currentTime = 7.0;
  bells.update(10);
  assert.equal(ctx.oscillators.length, firstCount, 'untrusted visibilitychange must not un-hide');

  // Untrusted pageshow is also ignored for un-hiding.
  win.emit('pageshow', { isTrusted: false });
  ctx.currentTime = 9.0;
  bells.update(10);
  assert.equal(ctx.oscillators.length, firstCount, 'untrusted pageshow must not un-hide');

  // Trusted visibilitychange back to visible restores playback.
  doc.emit('visibilitychange', { isTrusted: true });
  ctx.currentTime = 10.0;
  bells.update(10);
  const secondCount = ctx.oscillators.length;
  assert.ok(secondCount > firstCount, 'trusted visibilitychange un-hides');

  // pagehide (even untrusted) silences immediately and blocks scheduling until trusted pageshow.
  ctx.currentTime = 10.05;
  win.emit('pagehide', { isTrusted: false });
  const recentGains = ctx.gains.slice(firstCount);
  for (const g of recentGains) {
    assert.ok(g.gain.calls.some((c) => c.op === 'cancelScheduledValues'));
    assert.equal(g.gain.calls[g.gain.calls.length - 1].val, 0);
  }
  ctx.currentTime = 15.0;
  bells.update(10);
  assert.equal(ctx.oscillators.length, secondCount, 'silent after pagehide');

  // Untrusted pageshow still ignored; trusted pageshow restores playback.
  win.emit('pageshow', { isTrusted: false });
  ctx.currentTime = 17.0;
  bells.update(10);
  assert.equal(ctx.oscillators.length, secondCount);

  win.emit('pageshow', { isTrusted: true });
  ctx.currentTime = 19.0;
  bells.update(10);
  assert.ok(ctx.oscillators.length > secondCount, 'trusted pageshow un-hides');

  bells.dispose();

  // Starting while already hidden stays silent until a trusted visibilitychange to visible.
  const win2 = makeEventTarget();
  const doc2 = makeDoc('hidden');
  const audio2 = makeFakeAudioEnv({ initialState: 'running' });
  const bells2 = createBells({ engine: { settings: {} }, doc: doc2, win: win2, AudioCtor: audio2.AudioCtor });
  win2.emit('pointerdown', { isTrusted: true });
  bells2.update(10);
  assert.equal(audio2.contexts.length, 0, 'gesture while hidden does not start audio');
  doc2.visibilityState = 'visible';
  doc2.emit('visibilitychange', { isTrusted: false });
  win2.emit('pointerdown', { isTrusted: true });
  bells2.update(10);
  assert.equal(audio2.contexts.length, 0, 'untrusted visibilitychange from initial hidden does not un-hide');
  doc2.emit('visibilitychange', { isTrusted: true });
  win2.emit('pointerdown', { isTrusted: true });
  bells2.update(10);
  assert.equal(audio2.contexts.length, 1);
  assert.ok(audio2.contexts[0].oscillators.length >= 2);
  bells2.dispose();
});

test('rule 3: sound plays only when context.state is exactly running; resume() never called from update()', () => {
  const win = makeEventTarget();
  const doc = makeDoc('visible');
  const audio = makeFakeAudioEnv({ initialState: 'running' });
  const bells = createBells({ engine: { settings: {} }, doc, win, AudioCtor: audio.AudioCtor });

  win.emit('pointerdown', { isTrusted: true });
  const ctx = audio.contexts[0];
  assert.equal(ctx.calls.filter((c) => c.op === 'resume').length, 0);

  for (const badState of ['suspended', 'interrupted', 'closed', 'paused', undefined]) {
    ctx.state = badState;
    ctx.currentTime += 5.0;
    const beforeOsc = ctx.oscillators.length;
    const beforeResume = ctx.calls.filter((c) => c.op === 'resume').length;
    bells.update(10);
    assert.equal(ctx.oscillators.length, beforeOsc, `state ${String(badState)} must be silent`);
    assert.equal(ctx.calls.filter((c) => c.op === 'resume').length, beforeResume, 'update() must never call resume()');
  }

  // Interrupted state is resumed only on the next trusted gesture (not untrusted).
  ctx.state = 'interrupted';
  win.emit('keydown', { isTrusted: false });
  assert.equal(ctx.calls.filter((c) => c.op === 'resume').length, 0);

  win.emit('keydown', { isTrusted: true });
  assert.equal(ctx.calls.filter((c) => c.op === 'resume').length, 1);
  assert.equal(ctx.state, 'running');

  ctx.currentTime += 5.0;
  bells.update(10);
  assert.ok(ctx.oscillators.length >= 2);

  bells.dispose();
});

test('rule 4: silence whenever engine.settings.sound === false, read fresh on every jingle', () => {
  const win = makeEventTarget();
  const doc = makeDoc('visible');
  const audio = makeFakeAudioEnv({ initialState: 'running' });
  const engine = { settings: { sound: false } };
  const bells = createBells({ engine, doc, win, AudioCtor: audio.AudioCtor });

  win.emit('pointerdown', { isTrusted: true });
  const ctx = audio.contexts[0];

  // Initially muted: no jingle scheduled.
  ctx.currentTime = 1.0;
  bells.update(10);
  assert.equal(ctx.oscillators.length, 0);

  // Unmute dynamically (sound !== false): plays on next update without re-creating bells.
  engine.settings.sound = true;
  ctx.currentTime = 2.0;
  bells.update(10);
  const afterFirst = ctx.oscillators.length;
  assert.ok(afterFirst >= 2);

  // Mute again mid-jingle: silences active notes and refuses new jingles.
  engine.settings.sound = false;
  ctx.currentTime = 2.04;
  bells.update(10);
  for (const g of ctx.gains) {
    assert.ok(g.gain.calls.some((c) => c.op === 'cancelScheduledValues'));
    assert.equal(g.gain.calls[g.gain.calls.length - 1].val, 0);
  }
  ctx.currentTime = 6.0;
  bells.update(10);
  assert.equal(ctx.oscillators.length, afterFirst);

  // Remove settings object completely: undefined !== false, so sound resumes.
  delete engine.settings;
  ctx.currentTime = 8.0;
  bells.update(10);
  assert.ok(ctx.oscillators.length > afterFirst);

  bells.dispose();
});

test('rule 5: stop() silences and keeps bells usable; dispose() silences, removes listeners, closes context, disables update()', () => {
  const win = makeEventTarget();
  const doc = makeDoc('visible');
  const audio = makeFakeAudioEnv({ initialState: 'running' });
  const bells = createBells({ engine: { settings: {} }, doc, win, AudioCtor: audio.AudioCtor });

  assert.ok(win.listenerCount() > 0);
  assert.ok(doc.listenerCount() > 0);

  win.emit('pointerdown', { isTrusted: true });
  const ctx = audio.contexts[0];
  ctx.currentTime = 1.0;
  bells.update(15);
  const afterFirst = ctx.oscillators.length;
  assert.ok(afterFirst >= 2);

  // stop() silences immediately...
  ctx.currentTime = 1.04;
  bells.stop();
  for (const g of ctx.gains) {
    assert.ok(g.gain.calls.some((c) => c.op === 'cancelScheduledValues'));
    assert.equal(g.gain.calls[g.gain.calls.length - 1].val, 0);
  }
  // ...and keeps the object usable.
  ctx.currentTime = 2.0;
  bells.update(15);
  const afterSecond = ctx.oscillators.length;
  assert.ok(afterSecond > afterFirst, 'bells remain usable after stop()');

  // dispose() silences, removes every listener, closes the context, and makes update() a no-op.
  ctx.currentTime = 2.04;
  bells.dispose();
  assert.equal(win.listenerCount(), 0, 'all window listeners removed');
  assert.equal(doc.listenerCount(), 0, 'all document listeners removed');
  assert.equal(ctx.calls.filter((c) => c.op === 'close').length, 1, 'context closed');
  assert.equal(ctx.state, 'closed');

  const recentGains = ctx.gains.slice(afterFirst);
  for (const g of recentGains) {
    assert.ok(g.gain.calls.some((c) => c.op === 'cancelScheduledValues'));
    assert.equal(g.gain.calls[g.gain.calls.length - 1].val, 0);
  }

  // Subsequent update(), stop(), gestures, and second dispose() do nothing and never throw.
  ctx.currentTime = 10.0;
  bells.update(5);
  bells.stop();
  bells.dispose();
  win.emit('pointerdown', { isTrusted: true });
  assert.equal(ctx.oscillators.length, afterSecond);
  assert.equal(audio.contexts.length, 1);
  assert.equal(ctx.calls.filter((c) => c.op === 'close').length, 1);
});

test('rule 6: never touches localStorage, sessionStorage, cookies, IndexedDB, or writes to window/globalThis', () => {
  const prevLocal = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const prevSession = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  const prevIdb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');

  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('localStorage accessed'); } });
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, get() { throw new Error('sessionStorage accessed'); } });
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, get() { throw new Error('indexedDB accessed'); } });

  try {
    const win = makeEventTarget();
    Object.defineProperty(win, 'localStorage', { configurable: true, get() { throw new Error('win.localStorage accessed'); } });
    Object.defineProperty(win, 'sessionStorage', { configurable: true, get() { throw new Error('win.sessionStorage accessed'); } });
    Object.defineProperty(win, 'indexedDB', { configurable: true, get() { throw new Error('win.indexedDB accessed'); } });

    const doc = makeDoc('visible');
    Object.defineProperty(doc, 'cookie', {
      configurable: true,
      get() { throw new Error('cookie read'); },
      set() { throw new Error('cookie write'); },
    });

    const winKeysBefore = Object.keys(win).sort();
    const globalKeysBefore = Object.keys(globalThis).sort();
    const audio = makeFakeAudioEnv({ initialState: 'running' });

    const bells = createBells({ engine: { settings: {} }, doc, win, AudioCtor: audio.AudioCtor });
    win.emit('pointerdown', { isTrusted: true });
    bells.update(20);
    doc.visibilityState = 'hidden';
    doc.emit('visibilitychange', { isTrusted: true });
    doc.visibilityState = 'visible';
    doc.emit('visibilitychange', { isTrusted: true });
    bells.stop();
    bells.dispose();

    assert.deepEqual(Object.keys(win).sort(), winKeysBefore, 'nothing put on window');
    assert.deepEqual(Object.keys(globalThis).sort(), globalKeysBefore, 'nothing put on globalThis');
  } finally {
    if (prevLocal) Object.defineProperty(globalThis, 'localStorage', prevLocal);
    else delete globalThis.localStorage;
    if (prevSession) Object.defineProperty(globalThis, 'sessionStorage', prevSession);
    else delete globalThis.sessionStorage;
    if (prevIdb) Object.defineProperty(globalThis, 'indexedDB', prevIdb);
    else delete globalThis.indexedDB;
  }
});

test('rule 7: never throws when AudioCtor is missing/throwing, resume/close reject, or doc lacks visibilityState', async () => {
  // 7a. Missing AudioCtor
  {
    const win = makeEventTarget();
    const doc = makeDoc('visible');
    const bells = createBells({ engine: {}, doc, win, AudioCtor: null });
    assert.doesNotThrow(() => {
      win.emit('pointerdown', { isTrusted: true });
      bells.update(10);
      bells.stop();
      bells.dispose();
    });
  }

  // 7b. Throwing AudioCtor
  {
    const win = makeEventTarget();
    const doc = makeDoc('visible');
    function BadCtor() { throw new Error('audio blocked'); }
    const bells = createBells({ engine: {}, doc, win, AudioCtor: BadCtor });
    assert.doesNotThrow(() => {
      win.emit('pointerdown', { isTrusted: true });
      bells.update(10);
      bells.stop();
      bells.dispose();
    });
  }

  // 7c. Rejecting resume() and rejecting close() produce no throw and no unhandled rejection
  {
    const unhandled = [];
    const onUnhandled = (err) => unhandled.push(err);
    process.on('unhandledRejection', onUnhandled);
    try {
      const win = makeEventTarget();
      const doc = makeDoc('visible');
      const audio = makeFakeAudioEnv({ initialState: 'suspended', resumeBehavior: 'reject', closeBehavior: 'reject' });
      const bells = createBells({ engine: {}, doc, win, AudioCtor: audio.AudioCtor });
      win.emit('pointerdown', { isTrusted: true });
      bells.update(10);
      assert.equal(audio.contexts[0].oscillators.length, 0);
      bells.dispose();
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(unhandled.length, 0, 'no unhandled promise rejections');
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  }

  // 7d. Synchronously throwing resume() and close()
  {
    const win = makeEventTarget();
    const doc = makeDoc('visible');
    const audio = makeFakeAudioEnv({ initialState: 'suspended', resumeBehavior: 'throw', closeBehavior: 'throw' });
    const bells = createBells({ engine: {}, doc, win, AudioCtor: audio.AudioCtor });
    assert.doesNotThrow(() => {
      win.emit('pointerdown', { isTrusted: true });
      bells.update(10);
      bells.dispose();
    });
  }

  // 7e. Document without visibilityState (and null doc/win): silent, never throws
  {
    const win = makeEventTarget();
    const bareDoc = makeEventTarget(); // no visibilityState property
    const audio = makeFakeAudioEnv({ initialState: 'running' });
    const bells = createBells({ engine: {}, doc: bareDoc, win, AudioCtor: audio.AudioCtor });
    assert.doesNotThrow(() => {
      win.emit('pointerdown', { isTrusted: true });
      bells.update(10);
      win.emit('pageshow', { isTrusted: true });
      bells.update(10);
      bells.stop();
      bells.dispose();
    });
    assert.equal(audio.contexts.length, 0, 'doc without visibilityState stays silent');

    const bellsNoEnv = createBells({ engine: null, doc: null, win: null, AudioCtor: audio.AudioCtor });
    assert.doesNotThrow(() => {
      bellsNoEnv.update(10);
      bellsNoEnv.stop();
      bellsNoEnv.dispose();
    });
  }
});

test('rule 8: update() allocates no audio nodes or work while silent, out of range, or waiting between jingles', () => {
  const win = makeEventTarget();
  const doc = makeDoc('visible');
  const audio = makeFakeAudioEnv({ initialState: 'running' });
  const engine = { settings: { sound: true } };
  const bells = createBells({ engine, doc, win, AudioCtor: audio.AudioCtor });

  // Before gesture: 2000 frames do nothing.
  for (let i = 0; i < 2000; i++) bells.update(10);
  assert.equal(audio.contexts.length, 0);

  // Unlock via trusted gesture, then test out-of-range frames.
  win.emit('pointerdown', { isTrusted: true });
  const ctx = audio.contexts[0];
  for (let i = 0; i < 2000; i++) {
    ctx.currentTime += 0.016;
    bells.update(SANTA_BELLS_R);
    bells.update(250);
    bells.update(Infinity);
    bells.update(NaN);
  }
  assert.equal(ctx.calls.length, 0, 'no audio nodes allocated while out of range');

  // While muted: 2000 frames allocate nothing.
  engine.settings.sound = false;
  for (let i = 0; i < 2000; i++) {
    ctx.currentTime += 0.016;
    bells.update(5);
  }
  assert.equal(ctx.calls.length, 0, 'no audio nodes allocated while muted');

  // While hidden: 2000 frames allocate nothing.
  engine.settings.sound = true;
  doc.visibilityState = 'hidden';
  doc.emit('visibilitychange', { isTrusted: true });
  for (let i = 0; i < 2000; i++) {
    ctx.currentTime += 0.016;
    bells.update(5);
  }
  assert.equal(ctx.calls.length, 0, 'no audio nodes allocated while hidden');

  bells.dispose();
});

test('gain follows 0.035 * (1 - d / 130)^2 and is silent at 130 m and beyond', () => {
  const win = makeEventTarget();
  const doc = makeDoc('visible');
  const audio = makeFakeAudioEnv({ initialState: 'running' });
  const bells = createBells({ engine: { settings: {} }, doc, win, AudioCtor: audio.AudioCtor });

  win.emit('pointerdown', { isTrusted: true });
  const ctx = audio.contexts[0];

  // Silent at exact boundary and beyond.
  for (const far of [SANTA_BELLS_R, SANTA_BELLS_R + 0.001, 500, Infinity, NaN]) {
    ctx.currentTime += 2.0;
    bells.update(far);
    assert.equal(ctx.oscillators.length, 0, `distance ${far} must be silent`);
  }

  // Exact peak gain across distances in [0, 130).
  const distances = [0, 32.5, 65, 97.5, 129];
  for (const d of distances) {
    ctx.currentTime += 2.0;
    const prevGains = ctx.gains.length;
    bells.update(d);
    const jingleGains = ctx.gains.slice(prevGains);
    assert.ok(jingleGains.length >= 2, `jingle played at ${d} m`);
    const expected = 0.035 * (1 - d / SANTA_BELLS_R) ** 2;
    const got = maxScheduledGain(jingleGains);
    assert.ok(
      Math.abs(got - expected) < 1e-12,
      `at ${d} m expected peak ${expected}, got ${got}`,
    );
  }

  bells.dispose();
});

test('cadence: one jingle per 1.1 s on context clock, at most one ahead, never overlapping', () => {
  const win = makeEventTarget();
  const doc = makeDoc('visible');
  const audio = makeFakeAudioEnv({ initialState: 'running' });
  const bells = createBells({ engine: { settings: {} }, doc, win, AudioCtor: audio.AudioCtor });

  win.emit('pointerdown', { isTrusted: true });
  const ctx = audio.contexts[0];

  // Simulate 60 fps over 4.0 seconds -> should schedule jingles at t ~ 0.02, 1.12, 2.22, 3.32 (4 jingles).
  const jingleRanges = [];
  let prevOscCount = 0;
  for (let frame = 0; frame <= 240; frame++) {
    ctx.currentTime = frame / 60;
    bells.update(25);
    if (ctx.oscillators.length > prevOscCount) {
      const added = ctx.oscillators.slice(prevOscCount);
      assert.ok(added.length === 2 || added.length === 3, 'jingle has 2 or 3 notes');
      const minStart = Math.min(...added.map((o) => o.starts[0]));
      const maxStop = Math.max(...added.map((o) => o.stops[0]));
      // Scheduled at most one jingle ahead (tight lookahead, not multiple seconds ahead).
      assert.ok(minStart - ctx.currentTime < 0.1, 'scheduled tightly ahead of currentTime');
      jingleRanges.push({ start: minStart, stop: maxStop, scheduledAt: ctx.currentTime });
      prevOscCount = ctx.oscillators.length;
    }
  }

  assert.equal(jingleRanges.length, 4, '4 jingles in 4.0 s at 1.1 s cadence');
  for (let i = 1; i < jingleRanges.length; i++) {
    const gap = jingleRanges[i].start - jingleRanges[i - 1].start;
    assert.ok(Math.abs(gap - 1.1) < 0.03, `interval ${i} should be ~1.1 s (got ${gap})`);
    assert.ok(
      jingleRanges[i - 1].stop < jingleRanges[i].start,
      `jingle ${i - 1} (stop ${jingleRanges[i - 1].stop}) must finish before jingle ${i} (start ${jingleRanges[i].start})`,
    );
  }

  // Calling update() repeatedly at the exact same currentTime never schedules a second jingle ahead.
  const countBefore = ctx.oscillators.length;
  for (let i = 0; i < 20; i++) bells.update(25);
  assert.equal(ctx.oscillators.length, countBefore);

  bells.dispose();
});

test('held resume() promises resolved after hide, stop(), or dispose() do not start a sound', async () => {
  // Case A: held resume() resolves after page hide
  {
    const win = makeEventTarget();
    const doc = makeDoc('visible');
    const audio = makeFakeAudioEnv({ initialState: 'suspended', resumeBehavior: 'hold' });
    const bells = createBells({ engine: { settings: {} }, doc, win, AudioCtor: audio.AudioCtor });

    win.emit('pointerdown', { isTrusted: true });
    assert.equal(audio.pendingResumes.length, 1);
    bells.update(10);
    assert.equal(audio.contexts[0].oscillators.length, 0);

    // Hide the page before resume() resolves.
    doc.visibilityState = 'hidden';
    doc.emit('visibilitychange', { isTrusted: true });

    // Resolve resume() now; context becomes 'running', but page is hidden.
    audio.pendingResumes[0].resolve();
    await Promise.resolve();
    assert.equal(audio.contexts[0].oscillators.length, 0, 'resolving resume() after hide must not start sound');

    // Even update() while hidden must stay silent.
    bells.update(10);
    assert.equal(audio.contexts[0].oscillators.length, 0);
    bells.dispose();
  }

  // Case B: held resume() resolves after pagehide
  {
    const win = makeEventTarget();
    const doc = makeDoc('visible');
    const audio = makeFakeAudioEnv({ initialState: 'suspended', resumeBehavior: 'hold' });
    const bells = createBells({ engine: { settings: {} }, doc, win, AudioCtor: audio.AudioCtor });

    win.emit('touchend', { isTrusted: true });
    assert.equal(audio.pendingResumes.length, 1);
    win.emit('pagehide', { isTrusted: true });

    audio.pendingResumes[0].resolve();
    await Promise.resolve();
    assert.equal(audio.contexts[0].oscillators.length, 0, 'resolving resume() after pagehide must not start sound');
    bells.update(10);
    assert.equal(audio.contexts[0].oscillators.length, 0);
    bells.dispose();
  }

  // Case C: held resume() resolves after stop()
  {
    const win = makeEventTarget();
    const doc = makeDoc('visible');
    const audio = makeFakeAudioEnv({ initialState: 'suspended', resumeBehavior: 'hold' });
    const bells = createBells({ engine: { settings: {} }, doc, win, AudioCtor: audio.AudioCtor });

    win.emit('keydown', { isTrusted: true });
    assert.equal(audio.pendingResumes.length, 1);
    bells.update(10);
    bells.stop();

    audio.pendingResumes[0].resolve();
    await Promise.resolve();
    assert.equal(audio.contexts[0].oscillators.length, 0, 'resolving resume() after stop() must not start sound');
    bells.dispose();
  }

  // Case D: held resume() resolves after dispose()
  {
    const win = makeEventTarget();
    const doc = makeDoc('visible');
    const audio = makeFakeAudioEnv({ initialState: 'suspended', resumeBehavior: 'hold' });
    const bells = createBells({ engine: { settings: {} }, doc, win, AudioCtor: audio.AudioCtor });

    win.emit('pointerdown', { isTrusted: true });
    assert.equal(audio.pendingResumes.length, 1);
    bells.dispose();

    audio.pendingResumes[0].resolve();
    await Promise.resolve();
    bells.update(10);
    assert.equal(audio.contexts[0].oscillators.length, 0, 'resolving resume() after dispose() must not start sound');
  }
});
