// Quick win #6: clear-arc Quad spawn jitter. Runs the pure picker directly against public/data/world.json.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pickQuadSpawnPoint, quadAttractionWorldSpots, QUAD_ORIGIN, QUAD_SPAWN_FALLBACK } from './spawn.js';
import { SNOW_PILES } from '../../server/snow/protocol.js';
import { resolveGolemSpot } from '../../shared/golem.js';
import { buildingAt, waterAt } from '../year/chapter/geometry.js';
import { Collision } from './collision.js';

const world = JSON.parse(fs.readFileSync(new URL('../../public/data/world.json', import.meta.url), 'utf8'));
const heightAt = () => 18.55; // the Quad lawn's height (golem fallback y)
const noCollision = { solidAt: () => false, topUnder: () => -Infinity };
const EPS = 0.02; // 2-decimal rounding of the returned point

function assertClearSpawn(pt, { npcs = [], golem = resolveGolemSpot(world, heightAt), attractions = quadAttractionWorldSpots(world), collision = noCollision } = {}) {
  const dOrigin = Math.hypot(pt.x - QUAD_ORIGIN.x, pt.z - QUAD_ORIGIN.z);
  assert.ok(dOrigin >= 3.2 - EPS && dOrigin <= 5.4 + EPS, `radius in [3.2, 5.4]: got ${dOrigin}`);
  assert.ok(dOrigin <= 6.5 + EPS, `<= 6.5 m from Quad origin (hunt RESPAWN_M=8): got ${dOrigin}`);
  assert.ok(dOrigin >= 2.4, `>= 2.4 m from the exact QUAD_SPAWN bot origin: got ${dOrigin}`);
  for (const p of SNOW_PILES) {
    const edge = Math.hypot(pt.x - p.x, pt.z - p.z) - (p.radius || 1.4);
    assert.ok(edge >= 2.6 - EPS, `clear of snow pile ${p.id} by >= 2.6 m: got ${edge}`);
  }
  const dg = Math.hypot(pt.x - golem.x, pt.z - golem.z);
  assert.ok(dg >= 10.5 - EPS, `clear of the Snow Golem spot by >= 10.5 m: got ${dg}`);
  for (const a of attractions) {
    const da = Math.hypot(pt.x - a.x, pt.z - a.z);
    assert.ok(da >= 5.0 - EPS, `clear of a Quad attraction by >= 5.0 m: got ${da}`);
  }
  for (const n of npcs) {
    if (n && Number.isFinite(n.x) && Number.isFinite(n.z)) {
      assert.ok(Math.hypot(pt.x - n.x, pt.z - n.z) >= 2.2 - EPS, 'clear of NPCs by >= 2.2 m');
    }
  }
  assert.equal(collision.solidAt(pt.x, heightAt(pt.x, pt.z) + 1.0, pt.z), false, 'not inside a solid collider');
  assert.equal(buildingAt(world, pt.x, pt.z), null, 'not inside a building');
  assert.equal(waterAt(world, pt.x, pt.z), null, 'not in the water');
  assert.equal(pt.heading, -Math.PI / 2, 'faces -PI/2 (Morrill Hall / John Mackay)');
}

test('default Quad spawn lands on the clear arc and clears every obstacle in world.json', () => {
  const pt = pickQuadSpawnPoint({ world, heightAt, collision: noCollision, npcs: [] });
  assertClearSpawn(pt);
});

test('the picker is deterministic for a fixed rng and jitters across the clear arc across distinct seeds', () => {
  const a = pickQuadSpawnPoint({ world, heightAt, collision: noCollision, npcs: [], rng: () => 0.25 });
  const b = pickQuadSpawnPoint({ world, heightAt, collision: noCollision, npcs: [], rng: () => 0.25 });
  assert.deepEqual(a, b, 'same rng seed yields same point');
  assertClearSpawn(a);
  const seen = new Set();
  for (let i = 0; i < 12; i++) {
    const pt = pickQuadSpawnPoint({ world, heightAt, collision: noCollision, npcs: [], rng: () => i / 12 });
    assertClearSpawn(pt);
    seen.add(`${pt.x},${pt.z}`);
  }
  assert.ok(seen.size >= 8, `expected jitter spread across clear arc, got ${seen.size} unique spots`);
});

test('a placed NPC pushes the spawn point away (>= 2.2 m)', () => {
  const base = pickQuadSpawnPoint({ world, heightAt, collision: noCollision, npcs: [], rng: () => 0 });
  const moved = pickQuadSpawnPoint({ world, heightAt, collision: noCollision, npcs: [{ x: base.x, z: base.z }], rng: () => 0 });
  assert.notDeepEqual(moved, base, 'the occupied candidate is not reused');
  assertClearSpawn(moved, { npcs: [{ x: base.x, z: base.z }] });
});

test('a solid collider everywhere falls back to the deterministic open-lawn point', () => {
  const stuck = { solidAt: () => true, topUnder: () => -Infinity };
  const pt = pickQuadSpawnPoint({ world, heightAt, collision: stuck, npcs: [] });
  assert.deepEqual(pt, { x: QUAD_SPAWN_FALLBACK.x, z: QUAD_SPAWN_FALLBACK.z, heading: -Math.PI / 2 });
  // the fallback itself is on the clear arc and clear of the world's obstacles
  assertClearSpawn({ ...QUAD_SPAWN_FALLBACK }, { collision: noCollision });
});

test('with the real building colliders the spawn is not inside any solid', () => {
  const collision = new Collision();
  for (const b of world.buildings) {
    if (!Array.isArray(b.fp) || b.fp.length < 3) continue;
    // same collider the engine adds (src/engine/engine.js), pitched roofs approximated by eave
    collision.add({ type: 'poly', pts: b.fp, y0: (b.base ?? 0) - 2, y1: b.eave ?? 0, id: b.id });
  }
  const pt = pickQuadSpawnPoint({ world, heightAt, collision, npcs: [] });
  assertClearSpawn(pt, { collision });
});

test('custom golem/attraction obstacles are honoured through opts', () => {
  // 8 m off the origin on two sides: the eastern and southern arcs are blocked, the rest of the arc is clear
  const golemSpot = { x: QUAD_ORIGIN.x + 8, z: QUAD_ORIGIN.z, y: 18.5, rotY: 0 };
  const attractions = [{ x: QUAD_ORIGIN.x, z: QUAD_ORIGIN.z + 8 }];
  const pt = pickQuadSpawnPoint({ world, heightAt, collision: noCollision, npcs: [], golemSpot, attractions });
  assert.notDeepEqual(pt, { x: QUAD_SPAWN_FALLBACK.x, z: QUAD_SPAWN_FALLBACK.z, heading: QUAD_SPAWN_FALLBACK.heading }, 'a clear candidate exists, no fallback');
  assert.ok(Math.hypot(pt.x - golemSpot.x, pt.z - golemSpot.z) >= 10.5 - EPS, 'golem override respected');
  assert.ok(Math.hypot(pt.x - attractions[0].x, pt.z - attractions[0].z) >= 5.0 - EPS, 'attraction override respected');
  assertClearSpawn(pt, { golem: golemSpot, attractions });
});

test('the Quad attraction world spots come from the Quad frame of world.json', () => {
  const spots = quadAttractionWorldSpots(world);
  assert.ok(spots.length >= 4, 'at least the four attractions');
  for (const s of spots) {
    assert.ok(Number.isFinite(s.x) && Number.isFinite(s.z));
    assert.ok(Math.hypot(s.x - QUAD_ORIGIN.x, s.z - QUAD_ORIGIN.z) > 20, 'attractions stand well off the spawn arc');
  }
});
