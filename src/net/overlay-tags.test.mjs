// Which name tags of the talkable list are drawn: an entry's own range, and the cap of a group of entries.
import test from 'node:test';
import assert from 'node:assert/strict';
import { tagRangeFade, tagGroupCap, dropGroupOverflow } from './overlay.js';

// what the overlay does with the talkable list, without the canvas: nearest first, each with its strength
function pick(list, cx, cz, small) {
  const tags = [];
  for (const n of list) {
    const d = Math.hypot(n.x - cx, n.z - cz);
    if (d > 45) continue;
    const a = tagRangeFade(n, d, small);
    if (a <= 0) continue;
    tags.push({ id: n.id, d, a, group: n.tagGroup ?? null, groupCap: n.tagGroup != null ? tagGroupCap(n, small) : -1 });
  }
  tags.sort((p, q) => p.d - q.d);
  dropGroupOverflow(tags);
  return tags;
}
const hub = (id, x, z) => ({ id, x, z, tagRange: [8, 12], tagGroup: 'hub', tagGroupMax: [5, 8] });

test('an entry without the new fields is drawn as before, at any distance the overlay allows', () => {
  const plain = { id: 'plain', x: 0, z: 40 };
  assert.equal(tagRangeFade(plain, 40, true), 1);
  assert.equal(tagRangeFade(plain, 40, false), 1);
  assert.equal(tagGroupCap(plain, true), 0);
  assert.deepEqual(pick([plain], 0, 0, true).map((t) => t.id), ['plain']);
});

test('an entry is skipped beyond its range and fades over the last quarter of it', () => {
  const n = hub('n', 0, 0);
  assert.equal(tagRangeFade(n, 5.9, true), 1);
  assert.equal(tagRangeFade(n, 6, true), 1);
  assert.ok(Math.abs(tagRangeFade(n, 7, true) - 0.5) < 1e-9);
  assert.equal(tagRangeFade(n, 8, true), 0);
  assert.equal(tagRangeFade(n, 30, true), 0);
  assert.equal(tagRangeFade(n, 8.5, false), 1);
  assert.ok(Math.abs(tagRangeFade(n, 10.5, false) - 0.5) < 1e-9);
  assert.equal(tagRangeFade(n, 12, false), 0);
  assert.deepEqual(pick([hub('far', 0, 26)], 0, 0, false), []);
  assert.deepEqual(pick([hub('near', 0, 5)], 0, 0, true).map((t) => t.id), ['near']);
});

test('a range that is not a positive number leaves the entry as before', () => {
  assert.equal(tagRangeFade({ tagRange: [0, 0] }, 20, true), 1);
  assert.equal(tagRangeFade({ tagRange: ['x', null] }, 20, false), 1);
  assert.equal(tagRangeFade({ tagRange: [] }, 20, false), 1);
  assert.equal(tagRangeFade(null, 20, false), 1);
});

test('of one group only the nearest are drawn: five on a phone, eight on a desktop', () => {
  const ring = Array.from({ length: 12 }, (_, i) => hub(`p${i}`, 0, 1 + i * 0.5));
  assert.deepEqual(pick(ring, 0, 0, true).map((t) => t.id), ['p0', 'p1', 'p2', 'p3', 'p4']);
  assert.deepEqual(pick(ring, 0, 0, false).map((t) => t.id), ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7']);
});

test('two groups are counted apart, and entries without a group are never dropped', () => {
  const list = [
    { id: 'a1', x: 0, z: 1, tagGroup: 'a', tagGroupMax: [1, 2] },
    { id: 'b1', x: 0, z: 2, tagGroup: 'b', tagGroupMax: [1, 1] },
    { id: 'a2', x: 0, z: 3, tagGroup: 'a', tagGroupMax: [1, 2] },
    { id: 'free1', x: 0, z: 4 },
    { id: 'b2', x: 0, z: 5, tagGroup: 'b', tagGroupMax: [1, 1] },
    { id: 'a3', x: 0, z: 6, tagGroup: 'a', tagGroupMax: [1, 2] },
    { id: 'free2', x: 0, z: 7 },
  ];
  assert.deepEqual(pick(list, 0, 0, true).map((t) => t.id), ['a1', 'b1', 'free1', 'free2']);
  assert.deepEqual(pick(list, 0, 0, false).map((t) => t.id), ['a1', 'b1', 'a2', 'free1', 'free2']);
});

test('a group without a usable cap shows none of its members; one number serves both screens', () => {
  assert.equal(tagGroupCap({ tagGroup: 'g' }, true), 0);
  assert.equal(tagGroupCap({ tagGroup: 'g', tagGroupMax: 3 }, true), 3);
  assert.equal(tagGroupCap({ tagGroup: 'g', tagGroupMax: 3 }, false), 3);
  assert.equal(tagGroupCap({ tagGroup: 'g', tagGroupMax: [2.9, 4] }, true), 2);
  assert.equal(tagGroupCap({ tagGroup: 'g', tagGroupMax: [-1, 4] }, true), 0);
});

test('the list given to the overlay is not changed: clicking and markers still find everyone', () => {
  const ring = Array.from({ length: 12 }, (_, i) => hub(`p${i}`, 0, 1 + i * 0.5));
  const before = JSON.stringify(ring);
  pick(ring, 0, 0, true);
  assert.equal(JSON.stringify(ring), before);
  assert.equal(ring.length, 12);
});

test('dropping keeps the order and reuses the counting map', () => {
  const counts = new Map([['stale', 9]]);
  const tags = [{ id: 1, group: 'g', groupCap: 1 }, { id: 2, group: null, groupCap: -1 }, { id: 3, group: 'g', groupCap: 1 }];
  assert.equal(dropGroupOverflow(tags, counts), 2);
  assert.deepEqual(tags.map((t) => t.id), [1, 2]);
  assert.equal(counts.has('stale'), false);
});
