// #158: a simulated player's look carries a `body` like a real client's look in the `real` look, and only a body a
// person could have for that look. The client's table and resolver (src/real/people/avatar.js) are imported read-only:
// that module loads in Node (three.js core needs no DOM at import; src/real/people/people.test.mjs does the same).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HAIR_STYLES, BODIES, validLook, LOOK_KEYS } from '../../shared/protocol.js';
import { HAIR_GROUPS as CLIENT_GROUPS, personForLook } from '../../src/real/people/avatar.js';
import { HAIR_GROUPS, bodyFor, makeLook } from './sim/looks.js';
import { createHub } from '../core/hub.js';
import { testConfig } from '../core/testkit.js';

const people = JSON.parse(readFileSync(new URL('../../public/real/people/people.json', import.meta.url))).people;
const seeded = (seed) => { let r = seed; return () => { r = (r * 16807) % 2147483647; return r / 2147483647; }; };

// Every shipped body is reachable by a real player (via explicit body choice, issue #195) and every hair-style
// fallback stays within the same gender.

test('the server copy of the hair groups matches the client, covers all 16 bodies, and bodyFor matches personForLook including prototype keys', () => {
  assert.deepEqual(HAIR_GROUPS, CLIENT_GROUPS);
  const grouped = new Set(Object.values(HAIR_GROUPS).flat());
  assert.deepEqual([...grouped].sort(), [...BODIES].sort(), 'all 16 bodies appear in HAIR_GROUPS');
  for (const p of people) assert.equal(p.id[0], p.g, `${p.id}: the id starts with its gender`);
  for (const hs of [...HAIR_STYLES, 'toString', 'constructor', 'valueOf', '__proto__']) {
    for (const cur of [null, ...people.map((p) => p.id)]) {
      assert.equal(bodyFor(hs, cur), personForLook({ hairStyle: hs }, people, cur), `${hs} from ${cur}`);
    }
  }
});

test('every simulated look carries a shipped body (all 16 reached), passes validLook unchanged, and is deterministic', () => {
  const rand = seeded(158);
  const seenBodies = new Set();
  const byStyle = Object.fromEntries(HAIR_STYLES.map((hs) => [hs, new Set()]));
  for (let i = 0; i < 4000; i++) {
    const l = makeLook(rand);
    assert.ok(BODIES.includes(l.body), `body ${l.body}`);
    assert.equal(personForLook(l, people), l.body, `explicit body ${l.body} resolves to itself`);
    assert.deepEqual(validLook(l), l, 'the hub stores the look as made');
    // the same keys, in the same order, as the hub stores for a real client's look with a body
    assert.deepEqual(Object.keys(l), Object.keys(validLook({ ...l, body: 'm10' })));
    assert.deepEqual(Object.keys(l), [...Object.keys(LOOK_KEYS), 'style', 'cls', 'colorway', 'banner', 'saddle', 'trim', 'body']);
    seenBodies.add(l.body); byStyle[l.hairStyle].add(l.body);
  }
  // all 16 shipped bodies appear (issue #195)
  assert.deepEqual([...seenBodies].sort(), [...BODIES].sort());
  assert.ok(HAIR_STYLES.filter((hs) => byStyle[hs].size > 1).length >= 5, JSON.stringify(Object.fromEntries(Object.entries(byStyle).map(([k, v]) => [k, [...v]]))));
  // seeded: the same seed makes the same looks
  const a = seeded(7), b = seeded(7);
  for (let i = 0; i < 50; i++) assert.deepEqual(makeLook(a), makeLook(b));
});

test('a look changed during a session keeps the same gender and resolves consistently with personForLook', () => {
  const rand = seeded(42);
  let changed = 0;
  for (let i = 0; i < 2000; i++) {
    const before = makeLook(rand);
    const after = makeLook(rand, before.body);
    assert.ok(BODIES.includes(after.body));
    assert.equal(after.body, personForLook({ hairStyle: after.hairStyle }, people, before.body));
    assert.equal(after.body[0], before.body[0], `${before.body} -> ${after.body}: a pick never changes the gender`);
    if (after.body !== before.body) changed++;
  }
  assert.ok(changed > 0);
});

test('the hub keeps the body of a simulated player and sends it in join, as for a player', () => {
  const hub = createHub(testConfig());
  try {
    const look = makeLook(seeded(3));
    const bot = hub.addAmbient({ look, level: 3 });
    assert.equal(bot.look.body, look.body);
    assert.deepEqual(bot.look, look);
  } finally { hub.close?.(); }
});
