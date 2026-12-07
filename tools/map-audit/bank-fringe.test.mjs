// node --test tools/map-audit/bank-fringe.test.mjs
// The bank rule of the Real parking lots (issue #141) on a small made-up lot: a steep patch at the lot's outline
// is dropped; a steep patch inside the lot stays, also when a cut through the lot (what the road trim leaves)
// gives it an edge that one face only uses. Dropping that one would open a hole in the middle of a lot.
import assert from 'node:assert/strict';
import test from 'node:test';
import { dropBankFringe } from '../../src/real/ground/roads.js';

// A 10 m square lot of 1 m cells. East of x = 8 the ground climbs 4 m (the bank, at the outline). A 2.5 m ridge
// runs along x = 4 from z = 2 to z = 6 (inside), and the cells west of it, x 2..3, are cut out.
const RING = [[0, 0], [10, 0], [10, 10], [0, 10]];
const height = (x, z) => (x > 8 ? 2 * (x - 8) : x === 4 && z >= 2 && z <= 6 ? 2.5 : 0);
function lot() {
  const b = { pos: [100, 0, 100, 101, 0, 100, 100, 5, 101], idx: [0, 1, 2] }; // another area's face, on edge
  const first = b.pos.length / 3, at = (x, z) => first + x * 11 + z;
  for (let x = 0; x <= 10; x++) for (let z = 0; z <= 10; z++) b.pos.push(x, height(x, z), z);
  for (let x = 0; x < 10; x++)
    for (let z = 0; z < 10; z++) {
      if (x === 2 && z >= 2 && z < 6) continue; // the cut
      b.idx.push(at(x, z), at(x, z + 1), at(x + 1, z), at(x + 1, z), at(x, z + 1), at(x + 1, z + 1));
    }
  return b;
}
const centres = (b, firstIndex) => {
  const out = [];
  for (let i = firstIndex; i < b.idx.length; i += 3) {
    const [u, v, w] = [0, 1, 2].map((k) => 3 * b.idx[i + k]);
    out.push([(b.pos[u] + b.pos[v] + b.pos[w]) / 3, (b.pos[u + 2] + b.pos[v + 2] + b.pos[w + 2]) / 3]);
  }
  return out;
};

test('the bank at the outline is dropped, the ridge beside a cut inside the lot stays', () => {
  const b = lot(), before = centres(b, 3);
  const onBank = dropBankFringe(b, 3, [RING]);
  const after = centres(b, 3);
  assert.deepEqual(b.idx.slice(0, 3), [0, 1, 2], 'faces of other areas are not touched');
  assert.equal(before.filter(([x]) => x > 8).length, 40);
  assert.equal(after.filter(([x]) => x > 8).length, 0, 'the 40 faces of the bank are gone');
  assert.deepEqual(after, before.filter(([x]) => x <= 8), 'and nothing else is: the ridge keeps every face');
  assert.equal(after.filter(([x, z]) => x > 3 && x < 5 && z > 2 && z < 6).length, 16, 'the ridge is there');

  assert.equal(onBank(9, 5), true, 'on a dropped face');
  assert.equal(onBank(7.8, 5), true, 'within half a metre of one');
  assert.equal(onBank(7, 5), false);
  assert.equal(onBank(4, 4), false, 'the ridge is not a bank');
});

test('a steep patch that reaches a hole of the lot counts as reaching the outline', () => {
  const b = lot();
  const cut = [[2, 2], [3, 2], [3, 6], [2, 6]];
  dropBankFringe(b, 3, [RING, cut]);
  assert.equal(centres(b, 3).filter(([x, z]) => x > 3 && x < 4 && z > 2 && z < 6).length, 0);
});

test('a face that is a line in plan does not make every point of that line a bank', () => {
  // one wall face over the outline edge x = 10: its three corners are on one line in plan
  const b = { pos: [10, 0, 0, 10, 0, 10, 10, 3, 5], idx: [0, 1, 2] };
  const onBank = dropBankFringe(b, 0, [RING]);
  assert.equal(b.idx.length, 0, 'the wall face is dropped');
  assert.equal(onBank(10, 5), true);
  assert.equal(onBank(10, 40), false, '30 m along the same line');
});

test('a cut across a corner is not the outline, though both its ends are on it', () => {
  // one steep face whose edge from (0, 4) to (4, 0) runs through the inside of the lot
  const b = { pos: [0, 0, 4, 4, 0, 0, 4, 3, 4], idx: [0, 1, 2] };
  dropBankFringe(b, 0, [RING]);
  assert.deepEqual(b.idx, [0, 1, 2]);
});
