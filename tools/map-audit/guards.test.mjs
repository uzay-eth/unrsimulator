// Issue #139: two regressions the map audit could not see.
//   1. guards.mjs only proves that grade-seated spans carry no rail. Removing the rails from every raised span passed.
//   2. the sidewalk apron and the tree wells append to each look's own vertex buffers; a short or non-finite attribute
//      draws garbage without any error.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { inspectGuards } from './guard-retention.mjs';
import { BUILDS, geometryProblems, inspectRoadAttributes } from './road-attributes.mjs';

const spans = inspectGuards();
const raised = spans.filter(s => !s.seated);
const sum = (rows, key) => rows.reduce((n, r) => n + r[key], 0);

test('grade-seated spans carry no guard (the check of guards.mjs)', () => {
  const seated = spans.filter(s => s.seated);
  assert.equal(seated.length, 10);
  assert.ok(seated.some(s => s.id === 'w354410881'), 'Fitzgerald');
  assert.deepEqual(seated.filter(s => s.posts || s.rails), []);
});

test('raised spans keep their guards', () => {
  // 2026-12-05: 58 raised spans, 56 with rails, 1,210 posts, 1,095 rail sections (54, 1,198 and 1,087 before the two
  // short spans of issue #197 were railed). Floors, not pins.
  assert.equal(raised.length, 58);
  assert.ok(raised.filter(s => s.rails).length >= 50, 'raised spans with rails');
  assert.ok(sum(raised, 'posts') >= 1000 && sum(raised, 'rails') >= 900, 'posts and rail sections');
});

test('the Great Basin crossing over North Virginia Street is railed along its raised edges', () => {
  const span = spans.find(s => s.id === 'w34046829');
  assert.ok(span && !span.seated);
  assert.ok(span.posts >= 40 && span.rails >= 38, `builder count: ${span.posts} posts, ${span.rails} rails (was 43 and 41)`);
  // read from the span's own deck and beams, not from the builder's counter
  assert.ok(span.drop > 5, `deck ${span.drop} m above the street`);
  assert.ok(span.railed / span.raised >= 0.9, `${span.railed} of ${span.raised} m of raised edge has a rail above it (was 136.4 of 140.8)`);
});

test('across the map, most raised deck edge has a rail above it in the built geometry', () => {
  // 5,905.6 of 6,802.3 m (86.8 %; 5,846.0 m before issue #197). The rest is where a deck comes down to its bank or meets a building:
  // an interval gets a rail only when it is 0.5 m clear of the ground from end to end and hits no wall.
  const share = sum(raised, 'railed') / sum(raised, 'raised');
  assert.ok(share >= 0.8, `rail above ${(100 * share).toFixed(1)} % of raised edge`);
});

test('a span is credited only with its own rails', () => {
  // The first reading looked into the merged mesh from above and counted a wide deck's own top face, and the rail
  // of the carriageway beside it, as a rail. A span the builder gave no rail has no railed edge, and the reverse.
  assert.deepEqual(raised.filter(s => !s.rails && s.railed).map(s => s.id), []);
  assert.deepEqual(raised.filter(s => s.rails && !s.railed).map(s => s.id), []);
  // the two motorway carriageways side by side (14 m wide, decks 0.85 m deep): each has bare approaches of its own
  for (const id of ['w32776298', 'w34144629']) {
    const span = spans.find(s => s.id === id);
    assert.ok(span.bare > 20 && span.railed > 60, `${id}: ${span.railed} m railed, ${span.bare} m bare (was about 71 and 27)`);
  }
});

test('no raised span with a real drop is left without a rail', () => {
  assert.deepEqual(raised.filter(s => !s.rails && s.drop >= 1).map(s => s.id), []);
});

test('a short span over a cutting is railed over its clear stretch (Lake Street, Valley Road: issue #197)', () => {
  // Three stations each: both intervals end on a bank, so no interval is clear from end to end and the builder gave
  // them no rail, although Lake Street's deck is 6 m above the ground. Each side now has a rail per interval over the
  // stretch that is 0.5 m or more clear: 4 rail sections and 6 posts a span.
  for (const [id, drop] of [['w769477925', 6], ['w306035622', 1.8]]) {
    const span = spans.find(s => s.id === id);
    assert.equal(span.stations, 3, id);
    assert.ok(span.drop >= drop, `${id}: deck ${span.drop} m above the ground`);
    assert.deepEqual([span.rails, span.posts], [4, 6], id);
    assert.ok(span.railed / span.raised >= 0.9, `${id}: ${span.railed} of ${span.raised} m of raised edge railed`);
  }
});

test('every road, walk, plaza, well and bridge mesh of every look has whole, finite vertex attributes', async () => {
  const rows = await inspectRoadAttributes();
  assert.deepEqual(rows.filter(r => r.problems.length).map(r => `${r.look} ${r.mesh}: ${r.problems.join('; ')}`), []);
  for (const [look] of BUILDS) {
    const names = rows.filter(r => r.look === look).map(r => r.mesh);
    for (const name of ['bridge-superstructures', 'tree-wells']) assert.ok(names.includes(name), `${look} draws ${name}`);
    if (look.startsWith('real-')) {
      for (const name of ['real-sidewalks', 'real-roads-asphalt', 'real-brick-plazas', 'real-curbs']) {
        assert.ok(names.includes(name), `${look} draws ${name}`);
      }
    }
    assert.ok(rows.filter(r => r.look === look).every(r => r.triangles > 0 && Number.isInteger(r.triangles)), look);
  }
});

test('the attribute check does catch a short, a non-finite, an out-of-range and a ragged buffer', () => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 0, 1], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1], 2));
  g.setIndex([0, 1, 2]);
  assert.deepEqual(geometryProblems(g), []);
  g.setAttribute('edge', new THREE.Float32BufferAttribute([0, 0], 1)); // one vertex short: the apron case
  g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, NaN, 0, 0, 1, 0], 3));
  g.setIndex([0, 1, 3]);
  assert.deepEqual(geometryProblems(g), [
    'edge: 2 entries for 3 vertices', 'normal: 1 values are not finite', 'index: 1 entries outside the vertices',
  ]);
  // an array that does not fill its last entry: three.js reports a fractional count
  const ragged = new THREE.BufferGeometry();
  ragged.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 0, 1], 3));
  ragged.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0], 2));
  assert.deepEqual(geometryProblems(ragged), [
    'uv: 3.5 entries for 3 vertices', 'uv: 7 values do not fill whole entries of 2',
  ]);
});
