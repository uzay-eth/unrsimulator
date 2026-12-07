// Spots: deterministic, counts per kind and set, walkable and reachable, never inside a building, water or any
// landmark solid as the client builds it (the real src/landmarks modules run here in Node with a collider recorder).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomBytes } from 'node:crypto';
import { buildSpots, COUNTS, seedRandom } from './spots.js';
import { buildLandmarkSolids, SOLIDS_FILE } from './solids.js';
import { campus } from '../ambient/sim/index.js';
import { KINDS, SETS } from '../../shared/hunt.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const C = campus();
const T = buildSpots({ campus: C });

// the client's landmarks and collision grid, built headless
async function clientColliders() {
  const { LANDMARKS } = await import(path.join(ROOT, 'src/landmarks/index.js'));
  const { Collision } = await import(path.join(ROOT, 'src/engine/collision.js'));
  const world = JSON.parse(readFileSync(path.join(ROOT, 'public/data/world.json'), 'utf8'));
  const byId = new Map(world.buildings.map((b) => [b.id, b]));
  const col = new Collision();
  const ctx = {
    world, heightAt: C.heightAt, building: (id) => byId.get(id) || null, addCollider: (c) => col.add(c), palette: {}, materials: {},
    findPlace: (t) => world.places.find((p) => p.name.toLowerCase().includes(String(t).toLowerCase())) || null,
    normalAt: () => ({ x: 0, y: 1, z: 0 }), quality: 'high', isMobile: false, config: {},
  };
  const failed = [];
  for (const L of LANDMARKS) { try { L.build(ctx); } catch (e) { failed.push(`${L.id}: ${e.message}`); } }
  return { col, failed };
}

test('spots: deterministic from the seed, another seed moves them', () => {
  const again = buildSpots({ campus: C });
  assert.deepEqual(again.spots, T.spots);
  const other = buildSpots({ campus: C, seed: 'other-seed' });
  assert.notDeepEqual(other.spots.map((s) => [s.x, s.z]), T.spots.map((s) => [s.x, s.z]));
});

test('spots: counts per kind and set', () => {
  for (const k of KINDS) {
    const n = T.counts[k.id] || 0;
    if (k.id === 'postcard') assert.equal(n, C.places.filter((p) => p.landmark).length, 'one postcard per landmark');
    else if (k.id === 'feather') assert.equal(n, 6);
    // pebbles: the lake shore is short; with landmark solids kept clear it holds 39 for the default seed (34-40 over
    // random seeds, the many-seeds test below)
    else if (k.id === 'pebble') assert.ok(n >= 34 && n <= COUNTS.common, `${n} pebbles`);
    else assert.equal(n, k.tier === 'common' ? COUNTS.common : COUNTS.rare, k.id);
  }
  for (const s of SETS) {
    const ps = T.spots.filter((x) => x.set === s.id);
    assert.equal(ps.length, 5, s.id);
    assert.deepEqual(ps.map((p) => p.piece).sort(), [0, 1, 2, 3, 4]);
  }
  assert.equal(new Set(T.spots.map((s) => s.id)).size, T.spots.length, 'unique ids');
});

test('spots: walkable, reachable on foot, never inside a building or water', () => {
  for (const s of T.spots) {
    assert.ok(!C.inside(s.x, s.z), `${s.id} inside a footprint or water`);
    if (s.kind === 'feather') continue; // on the stands (checked against the client's colliders below)
    assert.ok(!C.blocked(s.x, s.z), `${s.id} within the wall margin`);
    const n = C.nearestNode(s.x, s.z, 40);
    assert.ok(n >= 0 && C.live.includes(n), `${s.id} no footpath within 40 m`);
    assert.ok(C.segmentClear(C.nodes[n].x, C.nodes[n].z, s.x, s.z, 0.4), `${s.id} not reachable in a straight line`);
    assert.ok(Math.abs(s.y - C.heightAt(s.x, s.z)) < 0.05, `${s.id} y is the ground`);
  }
});

test('spots: in the right parts of campus', () => {
  const pl = (n) => C.placeByName.get(n);
  const d = (s, p) => Math.hypot(s.x - p.x, s.z - p.z);
  for (const s of T.spots.filter((x) => x.kind === 'lens')) assert.ok(d(s, pl('Fleischmann Planetarium')) <= 72, s.id);
  for (const s of T.spots.filter((x) => x.set === 'quad')) assert.ok(d(s, pl('The Quad')) <= 112, s.id);
  for (const s of T.spots.filter((x) => x.set === 'arts')) assert.ok(Math.min(d(s, pl('Church Fine Arts')), d(s, pl('Mathewson-IGT Knowledge Center'))) <= 92, s.id);
  for (const s of T.spots.filter((x) => x.kind === 'pebble')) assert.ok(d(s, pl('Manzanita Lake')) <= 200, s.id);
  for (const s of T.spots.filter((x) => x.kind === 'postcard')) assert.ok(s.landmark && d(s, C.nodes[pl(s.landmark).node]) <= 7, s.id);
  const hill = T.spots.filter((x) => x.set === 'hill'), quad = pl('The Quad');
  for (const s of hill) assert.ok(s.z < quad.z - 900, `${s.id} is not at the north end`);
});

test('spots: clear of every landmark solid; feathers stand on the top row of the stadium stands', async () => {
  const { col, failed } = await clientColliders();
  assert.deepEqual(failed, []);
  assert.ok(col.list.length > 200, `client colliders built: ${col.list.length}`);
  for (const s of T.spots) {
    const top = Math.max(C.heightAt(s.x, s.z), col.topUnder(s.x, s.z, s.y + 0.6));
    assert.ok(Math.abs(top - s.y) <= 0.6, `${s.id}: walking surface ${top.toFixed(2)} vs spot ${s.y}`);
    for (const h of [0.5, 1.0, 1.6]) assert.ok(!col.solidAt(s.x, s.y + h, s.z), `${s.id}: solid at +${h} m`);
  }
  for (const s of T.spots.filter((x) => x.kind === 'feather')) {
    const top = col.topUnder(s.x, s.z, s.y + 0.6);
    assert.ok(Math.abs(top - s.y) < 0.05, `${s.id}: stand top ${top} vs ${s.y}`);
    assert.ok(s.y - C.heightAt(s.x, s.z) > 8, `${s.id} is high up`);
  }
});

// ---------------------------------------------------------------- review N1 (docs/hunt/review-hunt-neon-2.md)
// The old generator folded the seed through 32-bit FNV-1a into mulberry32: 2^32 tables, brute-forced from the five Quad
// pieces in seconds. These pairs collide in that hash ('season-seed-462789' / '-679192') and in the first 32 bits of
// SHA-256 ('season-seed-4957' / '-73804'): with the whole seed keying the generator they give different tables.
test('N1: seeds that share a 32-bit hash give different tables; the generator is keyed by the whole seed', () => {
  const fnv = (s) => { let h = 2166136261 >>> 0; for (const ch of s) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619) >>> 0; } return h >>> 0; };
  const sha32 = (s) => createHash('sha256').update(s).digest().readUInt32BE(0);
  for (const [a, b, f] of [['season-seed-462789', 'season-seed-679192', fnv], ['season-seed-4957', 'season-seed-73804', sha32]]) {
    assert.equal(f(a), f(b), 'the pair shares the 32-bit hash');
    const A = buildSpots({ campus: C, seed: a }), B = buildSpots({ campus: C, seed: b });
    const same = A.spots.filter((s, i) => B.spots[i] && s.x === B.spots[i].x && s.z === B.spots[i].z && s.kind === B.spots[i].kind).length;
    assert.ok(same <= 30, `${a} / ${b}: ${same} of ${A.spots.length} spots in the same place`); // postcards/compasses sit near fixed nodes
    assert.notDeepEqual(A.spots.filter((s) => s.set === 'quad').map((s) => [s.x, s.z]), B.spots.filter((s) => s.set === 'quad').map((s) => [s.x, s.z]));
  }
  // one bit of the seed changes the stream from the first draw; the stream is uniform enough to place things
  const r1 = seedRandom('x'.repeat(42) + 'A'), r2 = seedRandom('x'.repeat(42) + 'B');
  const a = Array.from({ length: 4096 }, () => r1()), b = Array.from({ length: 8 }, () => r2());
  assert.notEqual(a[0], b[0]);
  assert.ok(a.every((v) => v >= 0 && v < 1));
  const mean = a.reduce((s, v) => s + v, 0) / a.length;
  assert.ok(Math.abs(mean - 0.5) < 0.02, `mean ${mean}`);
  const deterministic = seedRandom('unr-hunt-1');
  assert.deepEqual([deterministic(), deterministic()], (() => { const r = seedRandom('unr-hunt-1'); return [r(), r()]; })());
});

test('N1: random 256-bit seeds all build a table that holds every placement rule', async () => {
  const { col } = await clientColliders();
  const N = Number(process.env.HUNT_SEED_SWEEP || 8);
  const landmarks = C.places.filter((p) => p.landmark).length;
  for (let i = 0; i < N; i++) {
    const seed = randomBytes(32).toString('base64url');
    const R = buildSpots({ campus: C, seed });
    const ctx = `seed #${i}`;
    for (const k of KINDS) {
      const n = R.counts[k.id] || 0;
      if (k.id === 'postcard') assert.equal(n, landmarks, ctx);
      else if (k.id === 'pebble') assert.ok(n >= 34 && n <= COUNTS.common, `${ctx}: ${n} pebbles`); // the lake shore can fill up
      else assert.equal(n, k.tier === 'common' ? COUNTS.common : COUNTS.rare, `${ctx}: ${k.id}`);
    }
    for (const s of SETS) assert.equal(R.spots.filter((x) => x.set === s.id).length, 5, `${ctx}: set ${s.id}`);
    for (const s of R.spots) {
      assert.ok(!C.inside(s.x, s.z), `${ctx}: ${s.id} inside a footprint or water`);
      const top = Math.max(C.heightAt(s.x, s.z), col.topUnder(s.x, s.z, s.y + 0.6));
      assert.ok(Math.abs(top - s.y) <= 0.6, `${ctx}: ${s.id} walking surface ${top.toFixed(2)} vs ${s.y}`);
      for (const h of [0.5, 1.0, 1.6]) assert.ok(!col.solidAt(s.x, s.y + h, s.z), `${ctx}: ${s.id} solid at +${h} m`);
      if (s.kind === 'feather') { assert.ok(Math.abs(col.topUnder(s.x, s.z, s.y + 0.6) - s.y) < 0.05, `${ctx}: ${s.id} on the top row`); continue; }
      assert.ok(!C.blocked(s.x, s.z), `${ctx}: ${s.id} within the wall margin`);
      const n = C.nearestNode(s.x, s.z, 40);
      assert.ok(n >= 0 && C.segmentClear(C.nodes[n].x, C.nodes[n].z, s.x, s.z, 0.4), `${ctx}: ${s.id} not reachable`);
    }
  }
});

test('landmark solids: landmark-solids.json is what the client landmarks build now (else: node server/hunt/solids.js --write)', async () => {
  const now = await buildLandmarkSolids(ROOT);
  const file = JSON.parse(readFileSync(SOLIDS_FILE, 'utf8'));
  assert.ok(now.solids.length > 200);
  assert.deepEqual(file, JSON.parse(JSON.stringify(now)), 'stale: run node server/hunt/solids.js --write');
});
