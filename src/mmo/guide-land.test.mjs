// A broom never finishes a quest. Landing puts the player beside the entrance; the step waits for feet on the spot.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { atQuestSpot, atQuestEntrance, inLandZone, landBeside, mountedMode, QUEST_RING_M, QUEST_SPOT_M } from './guide/land.js';
import { createYear } from '../year/engine.js';

test('mounted flight is not a quest arrival, and the landing point sits short of the marker', () => {
  const spot = { x: 10, z: 20 };
  assert.equal(mountedMode('broom'), true);
  assert.equal(mountedMode('horse'), true);
  assert.equal(mountedMode('walk'), false);
  assert.equal(atQuestSpot({ x: 10, z: 20, mode: 'broom' }, spot), false);
  assert.equal(atQuestSpot({ x: 10, z: 20, mode: 'horse' }, spot), false);
  assert.equal(atQuestSpot({ x: 12, z: 20, mode: 'walk' }, spot, QUEST_SPOT_M), true);
  assert.equal(atQuestSpot({ x: 40, z: 20, mode: 'walk' }, spot, QUEST_SPOT_M), false);
  assert.equal(inLandZone({ x: 30, z: 20, mode: 'broom' }, spot, 48), true);
  assert.equal(inLandZone({ x: 30, z: 20, mode: 'walk' }, spot, 48), false);
  const beside = landBeside(spot, { x: 10, z: 40 });
  assert.ok(Math.hypot(beside.x - spot.x, beside.z - spot.z) > 5);
  assert.deepEqual(landBeside(spot, { x: 10, z: 40 }, () => true), spot);
  assert.equal(atQuestEntrance({ x: 0, z: 0, building: 'Hall' }, 2, 0), true);
  assert.equal(atQuestEntrance({ x: 0, z: 0, building: 'Hall' }, 20, 0), false);
  assert.equal(atQuestEntrance({ x: 0, z: 0 }, 2, 0), true, 'NevadaFIT statue uses the same ring');
  assert.equal(atQuestEntrance({ x: 0, z: 0 }, 10, 0), false);
});

test('NevadaFIT completes only on foot inside the target ring, never from the broom', () => {
  const statue = { x: 124.3, z: 431.4 };
  assert.equal(QUEST_SPOT_M, QUEST_RING_M);
  assert.equal(atQuestSpot({ x: statue.x, z: statue.z, mode: 'broom' }, statue), false);
  assert.equal(atQuestSpot({ x: statue.x, z: statue.z, mode: 'horse' }, statue), false);
  assert.equal(atQuestSpot({ x: statue.x + 2, z: statue.z, mode: 'walk' }, statue), true);
  assert.equal(atQuestSpot({ x: statue.x + 10, z: statue.z, mode: 'walk' }, statue), false);
  const hint = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(hint, /Land and walk to the entrance/);
  const ring = readFileSync(new URL('./guide/marker.js', import.meta.url), 'utf8');
  assert.match(ring, /RingGeometry\(2\.2, 3\.0/);
});

test('August does not advance while airborne, even on a low broom', () => {
  const year = createYear({ relaxedArrival: true });
  year.start('argenta', 'unsure');
  year.sample({ x: 1, z: 1, onFoot: false, airborne: true, lowBroom: true, nowMs: 1000, inside: true, outside: false, sunset: false });
  assert.equal(year.state.ticks, 0);
  year.sample({ x: 1, z: 1, onFoot: true, airborne: false, lowBroom: false, nowMs: 1500, inside: true, outside: false, sunset: false });
  assert.equal(year.state.ticks, 1);
});
