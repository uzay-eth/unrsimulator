// PLAY_FIRST save card scheduler (src/playfirst/prompt.js createSaveScheduler): the rules of when the card shows,
// proven on a fake clock. The DOM layer (mountSavePrompt) only feeds it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSaveScheduler, mountSavePrompt, PLAYFIRST_KEY, FIRST_DELAY, RETURN_DELAY, VISIT_DELAY, GAP, MAX_SHOWS } from './prompt.js';

const S = 1000;
const calmNow = { eligible: true, calm: true, cardOpen: false };

function memStorage(init = null) {
  const m = new Map(init ? [[PLAYFIRST_KEY, init]] : []);
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, map: m };
}
const throwing = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };

/** tick every second from `from` to `to` (inclusive); -> the times a 'show' came out */
function run(s, from, to, opts = calmNow) {
  const shows = [];
  for (let t = from; t <= to; t += S) if (s.tick(t, typeof opts === 'function' ? opts(t) : opts) === 'show') shows.push(t);
  return shows;
}

test('the timings are the spec\'s', () => {
  assert.equal(FIRST_DELAY, 8 * S); assert.equal(RETURN_DELAY, 6 * 60 * S); assert.equal(VISIT_DELAY, 20 * S);
  assert.equal(GAP, 20 * S); assert.equal(MAX_SHOWS, 3);
});

test('nothing before a reward or a later visit', () => {
  const s = createSaveScheduler({ storage: memStorage() });
  assert.deepEqual(run(s, 0, 600 * S), []);
});

test('first show: when the Quest Complete card closes, never on top of it', () => {
  const s = createSaveScheduler({ storage: memStorage() });
  s.reward(10 * S);
  // the card is open from before the reward until 40 s: nothing, even long after the 8 s
  const shows = run(s, 10 * S, 60 * S, (t) => ({ ...calmNow, cardOpen: t < 40 * S }));
  assert.deepEqual(shows, [40 * S], 'the first calm tick after the card closed');
  assert.equal(s.visible, true);
});

test('first show: 8 s after the reward when the card was never opened', () => {
  const s = createSaveScheduler({ storage: memStorage() });
  s.reward(100 * S);
  assert.deepEqual(run(s, 100 * S, 130 * S), [108 * S]);
});

test('a blocked moment is deferred, not dropped (tutorial, flight, window, class: calm false)', () => {
  const s = createSaveScheduler({ storage: memStorage() });
  s.reward(0);
  const shows = run(s, 0, 300 * S, (t) => ({ ...calmNow, calm: t >= 200 * S })); // flying until 200 s
  assert.deepEqual(shows, [200 * S]);
});

test('returns 6 minutes after a dismissal; at most 3 automatic shows in all', () => {
  const s = createSaveScheduler({ storage: memStorage() });
  s.reward(0);
  assert.deepEqual(run(s, 0, 10 * S), [8 * S]);
  s.dismiss(20 * S);
  assert.equal(s.visible, false);
  assert.deepEqual(run(s, 21 * S, 20 * S + RETURN_DELAY - S), [], 'not before 6 minutes');
  assert.deepEqual(run(s, 20 * S + RETURN_DELAY, 20 * S + RETURN_DELAY + 5 * S), [20 * S + RETURN_DELAY]);
  s.dismiss(400 * S);
  assert.deepEqual(run(s, 401 * S, 400 * S + RETURN_DELAY + 5 * S), [400 * S + RETURN_DELAY], 'the third');
  assert.equal(s.shows, 3);
  s.dismiss(800 * S);
  assert.deepEqual(run(s, 801 * S, 3600 * S), [], 'never a fourth');
});

test('a later visit: once, 20 s after play starts; never when this page earned the reward', () => {
  const s = createSaveScheduler({ storage: memStorage() });
  s.visit(50 * S);
  assert.deepEqual(run(s, 50 * S, 90 * S), [70 * S]);
  s.visit(100 * S); // a second call on the same page arms nothing
  s.dismiss(71 * S);
  assert.deepEqual(run(s, 72 * S, 72 * S + RETURN_DELAY + 2 * S), [71 * S + RETURN_DELAY], 'the dismissal return still applies');

  const here = createSaveScheduler({ storage: memStorage() });
  here.reward(0);
  here.visit(0);
  assert.deepEqual(run(here, 0, 30 * S), [8 * S], 'one show: the first, not a visit show as well');
});

test('never within 20 s of a previous automatic show (also across a reload in the same tab)', () => {
  const st = memStorage();
  const a = createSaveScheduler({ storage: st });
  a.reward(0);
  assert.deepEqual(run(a, 0, 10 * S), [8 * S]);
  const b = createSaveScheduler({ storage: st }); // a reload: same tab session
  b.visit(-20 * S); // play started at once: the visit is due at 0, but the last show was at 8 s
  assert.deepEqual(run(b, 9 * S, 40 * S), [28 * S], 'held until 20 s after the last show');
  assert.equal(b.shows, 2, 'the count went on from the stored one');
  const rec = JSON.parse(st.map.get(PLAYFIRST_KEY));
  assert.deepEqual(Object.keys(rec).sort(), ['last', 'n', 'v'], 'counts and times only');
});

test('the cap holds across reloads in one tab session', () => {
  const st = memStorage(JSON.stringify({ v: 1, n: 3, last: 1 }));
  const s = createSaveScheduler({ storage: st });
  s.reward(0);
  s.visit(0);
  assert.deepEqual(run(s, 0, 100 * S), []);
});

test('gone for good on sign-in; hidden while not eligible and shown again at the next calm moment', () => {
  const s = createSaveScheduler({ storage: memStorage() });
  s.reward(0);
  assert.deepEqual(run(s, 0, 10 * S), [8 * S]);
  assert.equal(s.tick(11 * S, { ...calmNow, eligible: false }), 'hide', 'visitorPlays(net) false: the card goes');
  assert.equal(s.visible, false);
  assert.equal(s.tick(12 * S, { ...calmNow, eligible: false }), null);
  assert.equal(s.tick(12.5 * S, { ...calmNow, calm: false }), null, 'eligible again but not calm: it waits');
  assert.equal(s.tick(12.7 * S, { ...calmNow, cardOpen: true }), null, 'never back over an open card');
  assert.equal(s.visible, false);
  assert.equal(s.tick(13 * S, calmNow), 'resume', 'back as it was once the page is eligible again and calm');
  assert.equal(s.shows, 1, 'not counted as another show');
  assert.equal(s.visible, true);
  s.signedIn();
  s.reward(20 * S); s.visit(20 * S);
  assert.deepEqual(run(s, 20 * S, 2000 * S), [], 'nothing after the sign-in');
  assert.equal(s.gone, true);

  const t = createSaveScheduler({ storage: memStorage() });
  t.reward(0);
  assert.deepEqual(run(t, 0, 30 * S, (x) => ({ ...calmNow, eligible: x >= 20 * S })), [20 * S], 'a reward while the page did not yet say: shown once it does');
});

test('storage unavailable (throws, missing, junk): never throws, the rules hold for this page', () => {
  for (const storage of [throwing, null, memStorage('not json'), memStorage(JSON.stringify({ n: -4, last: 'x' }))]) {
    const s = createSaveScheduler({ storage });
    s.reward(0);
    assert.deepEqual(run(s, 0, 10 * S), [8 * S]);
    s.dismiss(10 * S);
    assert.equal(run(s, 11 * S, 10 * S + RETURN_DELAY).length, 1);
  }
});

test('the DOM layer without a document is inert (node, tests): no throw, the scheduler is there', () => {
  const p = mountSavePrompt({ api: {}, engine: {}, layer: null });
  assert.equal(p.el, null);
  assert.doesNotThrow(() => { p.reward(); p.visit(); p.update(); });
  assert.equal(typeof p.scheduler.tick, 'function');
});
