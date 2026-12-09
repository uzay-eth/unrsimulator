// Unit tests for src/quadhub/standers.js: pure body selection (pickBodies) and controller (createStanders).
import test from 'node:test';
import assert from 'node:assert/strict';
import { pickBodies, createStanders, STANDER_TIERS, HYSTERESIS_M } from './standers.js';

const person = (id, x, z = 0, extra = {}) => ({ id, x, y: 0, z, heading: 0, busy: false, ...extra });

test('pickBodies: empty or missing list returns an empty set', () => {
  assert.equal(pickBodies([], { x: 0, z: 0 }, 'low').size, 0);
  assert.equal(pickBodies(null, { x: 0, z: 0 }, 'high').size, 0);
});

test('pickBodies: enforces the three tiers caps and distances, nearest first', () => {
  // Place 12 people at 2, 4, 6, ..., 24 m along +x from camera at origin.
  const people = Array.from({ length: 12 }, (_, i) => person(`p${String(i + 1).padStart(2, '0')}`, (i + 1) * 2));
  const cam = { position: { x: 0, y: 2, z: 0 } };

  // low: at most 3 within 9 m -> distances 2, 4, 6
  const low = pickBodies(people, cam, 'low');
  assert.deepEqual([...low].sort(), ['p01', 'p02', 'p03']);
  assert.equal(STANDER_TIERS.low.cap, 3);
  assert.equal(STANDER_TIERS.low.range, 9);

  // medium: at most 5 within 14 m -> distances 2, 4, 6, 8, 10
  const med = pickBodies(people, cam, 'medium');
  assert.deepEqual([...med].sort(), ['p01', 'p02', 'p03', 'p04', 'p05']);
  assert.equal(STANDER_TIERS.medium.cap, 5);
  assert.equal(STANDER_TIERS.medium.range, 14);

  // high: at most 8 within 20 m -> distances 2..16
  const high = pickBodies(people, cam, 'high');
  assert.deepEqual([...high].sort(), ['p01', 'p02', 'p03', 'p04', 'p05', 'p06', 'p07', 'p08']);
  assert.equal(STANDER_TIERS.high.cap, 8);
  assert.equal(STANDER_TIERS.high.range, 20);

  // Distance limit applies even when fewer than cap are inside range.
  const sparse = [person('near', 8.9), person('edge', 9.0), person('outside', 9.1)];
  assert.deepEqual([...pickBodies(sparse, { x: 0, z: 0 }, 'low')].sort(), ['edge', 'near']);

  const sparseMed = [person('in', 14.0), person('out', 14.1)];
  assert.deepEqual([...pickBodies(sparseMed, { x: 0, z: 0 }, 'medium')], ['in']);

  const sparseHigh = [person('in', 20.0), person('out', 20.1)];
  assert.deepEqual([...pickBodies(sparseHigh, { x: 0, z: 0 }, 'high')], ['in']);
});

test('pickBodies: 1.5 m hysteresis prevents edge flicker in both directions across all tiers', () => {
  assert.equal(HYSTERESIS_M, 1.5);
  for (const [tier, { range }] of Object.entries(STANDER_TIERS)) {
    const cam = { x: 0, z: 0 };
    // Starting as card: outside range stays card; moving inside range turns into body.
    assert.equal(pickBodies([person('solo', range + 0.1)], cam, tier, new Set()).has('solo'), false, `${tier}: card stays card past range`);
    const becameBody = pickBodies([person('solo', range)], cam, tier, new Set());
    assert.equal(becameBody.has('solo'), true, `${tier}: becomes body at range`);

    // Moving outward: stays body inside range + 1.5 m, turns back to card only beyond range + 1.5 m.
    assert.equal(pickBodies([person('solo', range + 0.8)], cam, tier, becameBody).has('solo'), true, `${tier}: holds body mid-hysteresis`);
    assert.equal(pickBodies([person('solo', range + 1.5)], cam, tier, becameBody).has('solo'), true, `${tier}: holds body at range + 1.5`);
    const becameCard = pickBodies([person('solo', range + 1.51)], cam, tier, becameBody);
    assert.equal(becameCard.has('solo'), false, `${tier}: becomes card past range + 1.5`);

    // Moving back inward into hysteresis band: stays card until crossing back inside range.
    assert.equal(pickBodies([person('solo', range + 0.5)], cam, tier, becameCard).has('solo'), false, `${tier}: stays card returning into band`);
    assert.equal(pickBodies([person('solo', range - 0.01)], cam, tier, becameCard).has('solo'), true, `${tier}: becomes body again inside range`);
  }
});

test('pickBodies: busy and forced people are always bodies and do not count against the cap', () => {
  const people = [
    person('near1', 3),
    person('near2', 4),
    person('near3', 5),
    person('near4', 6),
    person('farBusy', 40, 0, { busy: true }),
    person('farForced', 50),
  ];
  const cam = { x: 0, z: 0 };

  // low cap = 3 applies only to non-busy, non-forced people -> near1, near2, near3 + farBusy + farForced = 5 bodies.
  const picked = pickBodies(people, cam, 'low', null, 'farForced');
  assert.deepEqual([...picked].sort(), ['farBusy', 'farForced', 'near1', 'near2', 'near3']);
  assert.equal(picked.has('near4'), false);

  // If one of the nearest people is forced, the cap of 3 still allows 3 other nearby people.
  const pickedNearForced = pickBodies(people, cam, 'low', null, 'near1');
  assert.deepEqual([...pickedNearForced].sort(), ['farBusy', 'near1', 'near2', 'near3', 'near4']);
});

test('pickBodies: ties are deterministic and prefer existing bodies', () => {
  const people = [person('charlie', 5, 0), person('alpha', 0, 5), person('delta', -5, 0), person('bravo', 0, -5)];
  const cam = { x: 0, z: 0 };

  // With no previous bodies, sorted deterministically by id -> alpha, bravo, charlie.
  const first = pickBodies(people, cam, 'low');
  assert.deepEqual([...first].sort(), ['alpha', 'bravo', 'charlie']);

  // Reversed input order yields the exact same result.
  const reversed = pickBodies([...people].reverse(), cam, 'low');
  assert.deepEqual([...reversed].sort(), ['alpha', 'bravo', 'charlie']);

  // If bravo, charlie, delta were already bodies, an exact tie keeps them instead of swapping in alpha.
  const keepPrev = pickBodies(people, cam, 'low', new Set(['bravo', 'charlie', 'delta']));
  assert.deepEqual([...keepPrev].sort(), ['bravo', 'charlie', 'delta']);

  // A strictly closer newcomer still beats the tied existing bodies.
  const withCloser = [person('alpha', 4.9, 0), person('bravo', 0, -5), person('charlie', 5, 0), person('delta', -5, 0)];
  const closerWins = pickBodies(withCloser, cam, 'low', new Set(['bravo', 'charlie', 'delta']));
  assert.deepEqual([...closerWins].sort(), ['alpha', 'bravo', 'charlie']);
});

function fakeHarness(initialPeople, { baked = false, failed = false } = {}) {
  let people = initialPeople.map((p) => ({ ...p }));
  const cardCalls = [];
  const cardState = new Map();
  const npcs = {
    standers: () => people,
    setCarded(id, on) {
      cardCalls.push([id, on]);
      cardState.set(id, on);
      return true;
    },
  };

  let pushed = [];
  let lastEnd = null;
  let beginCount = 0;
  const cards = {
    baked,
    failed,
    begin() {
      beginCount++;
      pushed = [];
    },
    push(entry) {
      pushed.push(entry);
      return true;
    },
    end(camera, night) {
      lastEnd = { camera, night, count: pushed.length };
    },
  };

  return {
    npcs,
    cards,
    cardCalls,
    cardState,
    get pushed() { return pushed; },
    get lastEnd() { return lastEnd; },
    get beginCount() { return beginCount; },
    setPeople(next) { people = next.map((p) => ({ ...p })); },
  };
}

test('createStanders: not baked cards far people without pushing; once baked pushes all carded people and stats sum', () => {
  const people = [
    person('p1', 3, 0),
    person('p2', 5, 0),
    person('p3', 7, 0),
    person('p4', 12, 0),
    person('p5', -15, 0), // behind the camera still counts as a card
  ];
  const h = fakeHarness(people, { baked: false, failed: false });
  const standers = createStanders({ npcs: h.npcs, cards: h.cards, quality: 'low' });
  const cam = { position: { x: 0, y: 2, z: 0 } };

  // Frame 1 (not baked): p4 and p5 become carded once each; nothing pushed to cards.
  standers.update(0.016, cam, 0.2);
  assert.deepEqual(h.cardCalls, [['p4', true], ['p5', true]]);
  assert.equal(h.pushed.length, 0);
  assert.deepEqual(standers.stats, { people: 5, bodies: 3, cards: 0, baked: false });

  // Frame 2 (unchanged, still not baked): no extra setCarded calls.
  standers.update(0.016, cam, 0.2);
  assert.equal(h.cardCalls.length, 2);
  assert.equal(h.pushed.length, 0);

  // Atlas finishes baking: carded people are now pushed every frame, stats sum to people.
  h.cards.baked = true;
  standers.update(0.016, cam, 0.75);
  assert.equal(h.cardCalls.length, 2, 'no redundant setCarded calls when baking finishes');
  assert.deepEqual(h.pushed.map((p) => p.id), ['p4', 'p5']);
  assert.equal(h.lastEnd.night, 0.75);
  assert.deepEqual(standers.stats, { people: 5, bodies: 3, cards: 2, baked: true });
  assert.equal(standers.stats.bodies + standers.stats.cards, standers.stats.people);

  // Camera moves near p4; before 0.25 s elapses the pick waits, then flips p4 -> body and p1 -> card once each.
  const camNearP4 = { position: { x: 12, y: 2, z: 0 } };
  standers.update(0.1, camNearP4, 0.5);
  assert.equal(h.cardCalls.length, 2, 'waits for 0.25 s cadence');
  standers.update(0.2, camNearP4, 0.5);
  // p4 is at 0 m, p3 at 5 m, p2 at 7 m; p1 is at 9 m (still within 9 + 1.5 hysteresis) so nearest 3 are p4, p3, p2.
  assert.deepEqual(h.cardCalls.slice(2), [['p1', true], ['p4', false]]);
  assert.deepEqual(h.pushed.map((p) => p.id), ['p1', 'p5']);
  assert.equal(standers.stats.bodies + standers.stats.cards, standers.stats.people);

  // Repeated frames at the same spot emit zero additional setCarded calls.
  standers.update(0.3, camNearP4, 0.5);
  assert.equal(h.cardCalls.length, 4);

  // setQuality('high') re-picks immediately on next frame (p1 at 9 m becomes body under cap 8 / range 20).
  standers.setQuality('high');
  standers.update(0.016, camNearP4, 0.5);
  assert.deepEqual(h.cardCalls.slice(4), [['p1', false]]);
  assert.deepEqual(standers.stats, { people: 5, bodies: 4, cards: 1, baked: true });

  // dispose uncards remaining carded people once.
  standers.dispose();
  assert.deepEqual(h.cardCalls.slice(5), [['p5', false]]);
});

test('createStanders: forcedBody flips immediately and failed bake uncards everyone with one warning', () => {
  const people = [person('p1', 3), person('p2', 20), person('p3', 25)];
  const h = fakeHarness(people, { baked: true, failed: false });
  let forced = null;
  const standers = createStanders({ npcs: h.npcs, cards: h.cards, quality: 'low', forcedBody: () => forced });
  const cam = { position: { x: 0, y: 2, z: 0 } };

  standers.update(0.016, cam, 0);
  assert.deepEqual(h.cardCalls, [['p2', true], ['p3', true]]);
  assert.deepEqual(standers.stats, { people: 3, bodies: 1, cards: 2, baked: true });

  // Opening the conversation box on p3 makes p3 a body immediately without waiting 0.25 s.
  forced = 'p3';
  standers.update(0.016, cam, 0);
  assert.deepEqual(h.cardCalls.slice(2), [['p3', false]]);
  assert.deepEqual(standers.stats, { people: 3, bodies: 2, cards: 1, baked: true });

  // Failed bake: nobody is carded, previously carded p2 is uncarded once, and exactly one console.warn fires.
  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    h.cards.baked = false;
    h.cards.failed = true;
    standers.update(0.016, cam, 0);
    standers.update(0.5, cam, 0);
    standers.update(0.5, cam, 0);
  } finally {
    console.warn = origWarn;
  }

  assert.equal(warnings.length, 1, 'warns once when atlas bake fails');
  assert.deepEqual(h.cardCalls.slice(3), [['p2', false]]);
  assert.equal(h.pushed.length, 0);
  assert.deepEqual(standers.stats, { people: 3, bodies: 3, cards: 0, baked: false });
  assert.equal(h.cardState.get('p2'), false);
  assert.equal(h.cardState.get('p3'), false);
});

test('createStanders: failed bake from the start never cards anyone and warns once', () => {
  const people = [person('a', 30), person('b', 40)];
  const h = fakeHarness(people, { baked: false, failed: true });
  const standers = createStanders({ npcs: h.npcs, cards: h.cards, quality: 'low' });
  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    standers.update(0.016, { position: { x: 0, y: 2, z: 0 } }, 0);
    standers.update(0.3, { position: { x: 0, y: 2, z: 0 } }, 0);
  } finally {
    console.warn = origWarn;
  }
  assert.equal(h.cardCalls.length, 0, 'nobody is ever carded');
  assert.equal(warnings.length, 1);
  assert.deepEqual(standers.stats, { people: 2, bodies: 2, cards: 0, baked: false });
});
