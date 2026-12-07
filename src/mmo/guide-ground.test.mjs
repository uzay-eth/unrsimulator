// Every quest and guide target stands on walkable ground, outside every building footprint.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { areaDistance, buildingAt, waterAt, waterDistance } from '../year/chapter/geometry.js';
import { ERRANDS, COLLECT_QUESTS } from './quests.js';
import { resolvePlaceTarget } from './guide/target.js';
import { resolveYearTarget } from './guide/year.js';
import august from '../year/chapter/august.json' with { type: 'json' };
import { septemberTargets } from '../year/september/chapter.js';
import { octoberTargets } from '../year/october/chapter.js';

const world = JSON.parse(readFileSync(new URL('../../public/data/world.json', import.meta.url), 'utf8'));

function assertGround(label, spot) {
  assert.ok(spot && Number.isFinite(spot.x) && Number.isFinite(spot.z), label + ' has a point');
  assert.equal(spot.top ?? null, null, label + ' is not above the ground');
  const hit = buildingAt(world, spot.x, spot.z);
  assert.equal(hit, null, `${label} is inside ${hit?.id || 'a building'} at ${spot.x}, ${spot.z}`);
  if (spot.kind !== 'area') {
    assert.equal(waterAt(world, spot.x, spot.z), null, `${label} is in the water at ${spot.x}, ${spot.z}`);
  }
}

test('the August lake stop stands on the shore, and its 3 m ring stays dry', () => {
  const spot = resolveYearTarget('august', { ticks: 3, college: 'unsure', hall: 'argenta' }, world);
  assertGround('Manzanita Lake', spot);
  const area = world.areas.find((a) => a.name === 'Manzanita Lake');
  const fromEdge = areaDistance(area, spot.x, spot.z);
  assert.ok(fromEdge >= 3, `the ring meets the water (${fromEdge.toFixed(2)} m from the edge)`);
  assert.ok(waterDistance(world, spot.x, spot.z) >= 3, 'another pond is inside the ring');
  const place = world.places.find((p) => p.name === 'Manzanita Lake');
  assert.ok(Math.hypot(spot.x - place.x, spot.z - place.z) > 10, 'not the point in the middle of the lake');
});

test('Pennington Student Achievement Center, the second August stop, is at the door', () => {
  const spot = resolveYearTarget('august', { ticks: 1, college: 'unsure', hall: 'argenta' }, world);
  assertGround('Pennington', spot);
  const centre = world.places.find((p) => p.name === 'William N Pennington Student Achievement Center');
  assert.ok(Math.hypot(spot.x - centre.x, spot.z - centre.z) > 1, 'not the roof centre');
});

test('no quest or guide target lies inside a building footprint or above the ground', () => {
  for (const q of ERRANDS) {
    assertGround(q.id, resolvePlaceTarget(q, null, world));
  }
  for (const q of COLLECT_QUESTS) {
    assertGround(q.id, resolvePlaceTarget(q, null, world));
  }
  for (const college of august.colleges) {
    for (let ticks = 0; ticks < 4; ticks++) {
      const spot = resolveYearTarget('august', { ticks, college: college.id, hall: 'argenta' }, world);
      if (spot) assertGround(`august ${college.id} tick ${ticks}`, spot);
    }
    for (const t of septemberTargets(world, college.id)) {
      assertGround(`september ${college.id} ${t.id}`, t);
    }
  }
  for (const t of octoberTargets(world)) assertGround('october ' + t.id, t);
});
