// A broom never finishes a quest. Landing puts the player beside the marker; on-foot arrival matches the ground ring.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  atQuestSpot, atQuestEntrance, arrivalHintFor, arrivalRadiusForTarget, questArrivalRadius,
  inLandZone, landBeside, mountedMode,
  QUEST_RING_M, QUEST_SPOT_M, BUILDING_DOOR_RING_M, YEAR_STATUE_RING_M, YEAR_BOX_DOOR_RING_M, YEAR_TRAILHEAD_RING_M,
} from './guide/land.js';
import { NEVADAFIT_QUEST } from './guide/nevadafit.js';
import { createYear } from '../year/engine.js';

test('mounted flight is not a quest arrival, and the landing point sits short of the marker', () => {
  const spot = { x: 10, z: 20 };
  assert.equal(mountedMode('broom'), true);
  assert.equal(mountedMode('horse'), true);
  assert.equal(mountedMode('walk'), false);
  assert.equal(atQuestSpot({ x: 10, z: 20, mode: 'broom' }, spot), false);
  assert.equal(atQuestSpot({ x: 10, z: 20, mode: 'horse' }, spot), false);
  assert.equal(atQuestSpot({ x: 24, z: 20, mode: 'walk' }, spot, QUEST_SPOT_M), true);
  assert.equal(atQuestSpot({ x: 40, z: 20, mode: 'walk' }, spot, QUEST_SPOT_M), false);
  assert.equal(inLandZone({ x: 30, z: 20, mode: 'broom' }, spot, 48), true);
  assert.equal(inLandZone({ x: 30, z: 20, mode: 'walk' }, spot, 48), false);
  const beside = landBeside(spot, { x: 10, z: 40 });
  assert.ok(Math.hypot(beside.x - spot.x, beside.z - spot.z) > 5);
  assert.deepEqual(landBeside(spot, { x: 10, z: 40 }, () => true), spot);
  assert.equal(atQuestEntrance({ x: 0, z: 0, building: 'Hall' }, YEAR_BOX_DOOR_RING_M, 0), true);
  assert.equal(atQuestEntrance({ x: 0, z: 0, building: 'Hall' }, 20, 0), false);
  assert.equal(atQuestEntrance({ x: 0, z: 0, id: 'statue' }, YEAR_STATUE_RING_M, 0), true);
  assert.equal(atQuestEntrance({ x: 0, z: 0, id: 'statue' }, YEAR_STATUE_RING_M + 2, 0), false);
  assert.equal(atQuestEntrance({ x: 0, z: 0, id: 'trailhead' }, YEAR_TRAILHEAD_RING_M, 0), true);
  assert.equal(atQuestEntrance({ x: 0, z: 0 }, 14, 0), true, 'open target uses QUEST_RING_M (14 m)');
  assert.equal(atQuestEntrance({ x: 0, z: 0 }, 20, 0), false);
});

test('NevadaFIT completes on foot within its 14 m ground ring, never from the broom, with clear proximity cues', () => {
  const statue = { x: 124.3, z: 431.4 };
  const nfRadius = questArrivalRadius(NEVADAFIT_QUEST, { spot: statue, place: statue });
  assert.equal(nfRadius, 14);
  assert.equal(QUEST_SPOT_M, QUEST_RING_M);
  assert.equal(atQuestSpot({ x: statue.x, z: statue.z, mode: 'broom' }, statue, nfRadius), false);
  assert.equal(atQuestSpot({ x: statue.x, z: statue.z, mode: 'horse' }, statue, nfRadius), false);
  assert.equal(atQuestSpot({ x: statue.x + 13.8, z: statue.z, mode: 'walk' }, statue, nfRadius), true);
  assert.equal(atQuestSpot({ x: statue.x + 14.5, z: statue.z, mode: 'walk' }, statue, nfRadius), false);

  assert.equal(arrivalHintFor({ x: statue.x + 18, z: statue.z, mode: 'walk' }, statue, nfRadius), 'Almost there, step into the ring');
  assert.equal(arrivalHintFor({ x: statue.x + 12, z: statue.z, mode: 'walk' }, statue, nfRadius), null);
  assert.equal(arrivalHintFor({ x: statue.x + 30, z: statue.z, mode: 'walk' }, statue, nfRadius), null);
  assert.equal(arrivalHintFor({ x: statue.x + 10, z: statue.z, mode: 'broom' }, statue, nfRadius), 'Land to check in');

  const buildingR = questArrivalRadius({ id: 'first-building', r: 28 }, { building: { fp: [] } });
  assert.equal(buildingR, BUILDING_DOOR_RING_M);
  assert.equal(arrivalRadiusForTarget({ arrivalRadius: 14 }), 14);

  const hint = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(hint, /Land to check in/);
  assert.match(hint, /Almost there, step into the ring/);
  const ring = readFileSync(new URL('./guide/marker.js', import.meta.url), 'utf8');
  assert.match(ring, /new RingGeometry\(/);
});

test('August does not advance while airborne, even on a low broom', () => {
  const year = createYear({ relaxedArrival: true });
  year.start('argenta', 'unsure');
  year.sample({ x: 1, z: 1, onFoot: false, airborne: true, lowBroom: true, nowMs: 1000, inside: true, outside: false, sunset: false });
  assert.equal(year.state.ticks, 0);
  year.sample({ x: 1, z: 1, onFoot: true, airborne: false, lowBroom: false, nowMs: 1500, inside: true, outside: false, sunset: false });
  assert.equal(year.state.ticks, 1);
});
