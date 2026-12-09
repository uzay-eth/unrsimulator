// Quick win #6 polish tests: the broom-land rooftop guard's pure landing search (run on public/data/world.json),
// the tutorial toast gate, and the real-skin loader's per-job timeout + busy tracking.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { findSafeLandingGround } from './tutorial-ui.js';
import { toastGateOpen } from '../ui/dialogue.js';
import { createLoader } from '../real/core/loader.js';
import { buildingAt, waterAt } from '../year/chapter/geometry.js';

const world = JSON.parse(fs.readFileSync(new URL('../../public/data/world.json', import.meta.url), 'utf8'));
const heightAt = () => 18.55;
const noCollision = { solidAt: () => false, topUnder: () => -Infinity };

// ---- findSafeLandingGround --------------------------------------------------------------------------------------

test('a point that is already clear walkable ground stays put', () => {
  const pt = findSafeLandingGround(world, 143.2, 506.6, noCollision, heightAt);
  assert.deepEqual(pt, { x: 143.2, z: 506.6 });
});

test('a rooftop point inside a building footprint moves to the nearest ground outside every building and the water', () => {
  const hall = world.buildings.find((b) => b.id === 'w354410145'); // Morrill Hall
  let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
  for (const [x, z] of hall.fp) { minx = Math.min(minx, x); maxx = Math.max(maxx, x); minz = Math.min(minz, z); maxz = Math.max(maxz, z); }
  const cx = (minx + maxx) / 2, cz = (minz + maxz) / 2;
  assert.ok(buildingAt(world, cx, cz), 'the footprint centre is inside the building');
  const pt = findSafeLandingGround(world, cx, cz, noCollision, heightAt);
  assert.equal(buildingAt(world, pt.x, pt.z), null, 'landing is outside every building footprint');
  assert.equal(waterAt(world, pt.x, pt.z), null, 'landing is not in the water');
  assert.ok(Math.hypot(pt.x - cx, pt.z - cz) < 60, 'nearby, not across the map');
});

test('a point in Manzanita Lake moves onto dry land', () => {
  const lake = world.places.find((p) => p.name === 'Manzanita Lake');
  assert.ok(waterAt(world, lake.x, lake.z), 'the lake place point is water');
  const pt = findSafeLandingGround(world, lake.x, lake.z, noCollision, heightAt);
  assert.equal(waterAt(world, pt.x, pt.z), null, 'landing is dry');
  assert.equal(buildingAt(world, pt.x, pt.z), null);
});

test('solid colliders are avoided too', () => {
  const hall = world.buildings.find((b) => b.id === 'w354410145'); // Morrill Hall
  let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
  for (const [x, z] of hall.fp) { minx = Math.min(minx, x); maxx = Math.max(maxx, x); minz = Math.min(minz, z); maxz = Math.max(maxz, z); }
  const cx = (minx + maxx) / 2, cz = (minz + maxz) / 2;
  const collision = {
    solidAt: (x, y, z) => Math.hypot(x - cx, z - cz) < 8,
    topUnder: () => -Infinity,
  };
  const pt = findSafeLandingGround(world, cx, cz, collision, heightAt);
  assert.ok(Math.hypot(pt.x - cx, pt.z - cz) >= 8 - 0.01, 'outside the solid disc');
  assert.equal(buildingAt(world, pt.x, pt.z), null);
});

test('a raised surface (collider top above terrain + 1.5, including tall roofs > 6 m) is not walkable', () => {
  const collision = {
    solidAt: () => false,
    topUnder: (x, z, maxY) => (Math.hypot(x - 143.2, z - 506.6) < 10 && maxY >= 38 ? 38 : -Infinity),
  };
  const pt = findSafeLandingGround(world, 143.2, 506.6, collision, heightAt);
  assert.ok(Math.hypot(pt.x - 143.2, pt.z - 506.6) >= 10 - 0.01, 'moved off the 20 m tall roof disc');
});

test('when everything is blocked the last resort is the input point (never a bogus coordinate)', () => {
  const collision = { solidAt: () => true, topUnder: () => 999 };
  const pt = findSafeLandingGround(world, 100, 100, collision, heightAt);
  assert.deepEqual(pt, { x: 100, z: 100 });
});

// ---- tutorial toast gate ----------------------------------------------------------------------------------------

test('toasts are suppressed while the tutorial is active unless onboarding/forced', () => {
  const apiOff = { onboard: { tutorial: { active: false } } };
  const apiOn = { onboard: { tutorial: { active: true } } };
  assert.equal(toastGateOpen(apiOff, null), true);
  assert.equal(toastGateOpen(apiOn, null), false);
  assert.equal(toastGateOpen(apiOn, {}), false);
  assert.equal(toastGateOpen(apiOn, { onboarding: true }), true);
  assert.equal(toastGateOpen(apiOn, { force: true }), true);
  assert.equal(toastGateOpen({}, null), true, 'no onboard seam: toasts show');
  assert.equal(toastGateOpen(null, null), true);
});

// ---- real-skin loader -------------------------------------------------------------------------------------------

const loaderCtx = { getPlayer: () => ({ x: 0, z: 0 }), quality: 'low' };

test('loader runs queued jobs nearest-first, tracks busy, and always settles', async () => {
  const busy = [];
  const loader = createLoader(loaderCtx, (b) => busy.push(b));
  assert.equal(loader.isBusy(), false);
  const order = [];
  const pFar = loader.enqueue({ x: 100, z: 0, load: async () => { order.push('far'); return 1; } });
  const pNear = loader.enqueue({ x: 1, z: 0, load: async () => { order.push('near'); return 2; } });
  assert.equal(loader.isBusy(), true, 'queued before start counts as busy');
  loader.start();
  assert.deepEqual(await Promise.all([pFar, pNear]), [1, 2]);
  assert.deepEqual(order, ['near', 'far'], 'nearest to the player first');
  await loader.idle();
  assert.equal(loader.isBusy(), false);
  assert.deepEqual(busy, [true, false], 'setBusy(true) on drain, setBusy(false) in the finally');
});

test('a stalled asset job is rejected by the per-job timeout and the queue moves on', async () => {
  const busy = [];
  const loader = createLoader(loaderCtx, (b) => busy.push(b), { jobTimeoutMs: 60 });
  loader.start();
  const stuck = loader.enqueue({ x: 0, z: 0, load: () => new Promise(() => {}) }); // never settles
  const after = loader.enqueue({ x: 0, z: 0, load: async () => 'ok' });
  await assert.rejects(stuck, /timed out after 60 ms/);
  assert.equal(await after, 'ok', 'the next job still runs after a timed-out one');
  await loader.idle();
  assert.equal(loader.isBusy(), false, 'busy cleared once the queue empties');
  assert.deepEqual(busy, [true, false]);
});

test('the default job timeout is 20000 ms and a fast job is unaffected; no timer keeps the process open', async () => {
  const loader = createLoader(loaderCtx, () => {}); // no opts: default 20000
  loader.start();
  const p = loader.enqueue({ x: 0, z: 0, load: async () => 42 });
  assert.equal(await p, 42);
  await loader.idle();
  assert.equal(loader.isBusy(), false);
  // if the safety timer were left pending, `node --test` would hang at exit; reaching here is the proof
});

test('a synchronously throwing job rejects without wedging the queue', async () => {
  const loader = createLoader(loaderCtx, () => {}, { jobTimeoutMs: 1000 });
  loader.start();
  const bad = loader.enqueue({ x: 0, z: 0, load: () => { throw new Error('boom'); } });
  const good = loader.enqueue({ x: 0, z: 0, load: async () => 'fine' });
  await assert.rejects(bad, /boom/);
  assert.equal(await good, 'fine');
  await loader.idle();
  assert.equal(loader.isBusy(), false);
});

test('tutorial-ui rooftop guard never drops a player while flying on broom and rescues after dismount over a tall roof', () => {
  const src = fs.readFileSync(new URL('./tutorial-ui.js', import.meta.url), 'utf8');
  assert.match(src, /if \(!p \|\| p\.mode === 'broom'/, 'rooftopGuard must skip while flying on a broom');
  assert.match(src, /if \(landGuardT > 0 && p\.mode !== 'broom'\) rooftopGuard\(p\)/, 'only invokes rooftopGuard off-broom');
  assert.match(src, /const active = mounted && machine\.active;\s*if \(!active && landGuardT <= 0\) return;/, 'guard continues after cleanup during descent');
});

test('showToast(text, opts) forwards opts through ui/index.js and ui/hud.js to dialogue.js, and tutorial start preserves onboarding toasts', () => {
  const uiIndexSrc = fs.readFileSync(new URL('../ui/index.js', import.meta.url), 'utf8');
  const uiHudSrc = fs.readFileSync(new URL('../ui/hud.js', import.meta.url), 'utf8');
  const dlgSrc = fs.readFileSync(new URL('../ui/dialogue.js', import.meta.url), 'utf8');
  const tutSrc = fs.readFileSync(new URL('./tutorial-ui.js', import.meta.url), 'utf8');
  assert.match(uiIndexSrc, /showToast\(text,\s*opts\)\s*\{[^}]*getHUD\(\)\.showToast\(text,\s*opts\)/, 'src/ui/index.js must forward opts');
  assert.match(uiHudSrc, /showToast:\s*\(t,\s*opts\)\s*=>\s*dlg\.showToast\(t,\s*opts\)/, 'src/ui/hud.js must forward opts');
  assert.match(dlgSrc, /toast\.dataset\.onboarding\s*=/, 'src/ui/dialogue.js tags onboarding/forced toasts');
  assert.match(tutSrc, /staleToast\.dataset\?\.onboarding\s*!==\s*'1'/, 'tutorial start preserves onboarding toasts');
});
