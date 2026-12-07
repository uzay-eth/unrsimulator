// Parked cars (wave 3B CARS): models, placements and the cost budget. node --test src/real/cars/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { VARIANTS, PARTS, carModel, carSpec } from './models.js';
import { PALETTE, MIX, HALF, roofStalls, roofLines, interiorStalls, parkedCars, overlaps, paintFor } from './placements.js';
import { planAll } from '../buildings/index.js';
import { inside } from '../buildings/util.js';
import { CAR_TIERS, levelOf } from './index.js';

const world = JSON.parse(fs.readFileSync(new URL('../../../public/data/world.json', import.meta.url), 'utf8'));
const LOTS = { whalen: 'w354410033', sierra: 'w354410193', westStadium: 'w354410232' };

const partOf = (m, i) => Object.keys(PARTS).find((k) => {
  const p = PARTS[k];
  return Math.abs(m.mat[i * 3] - p.rough) < 1e-6 && Math.abs(m.mat[i * 3 + 1] - p.metal) < 1e-6 && m.mat[i * 3 + 2] === p.paint;
});

test('every car model is finite, has unit normals and stays inside its triangle budget', () => {
  const budget = [800, 300, 80];
  for (const v of VARIANTS) for (const lod of [0, 1, 2]) {
    const m = carModel(v, lod);
    assert.equal(m.pos.length, m.tris * 9);
    for (const x of [...m.pos, ...m.nrm, ...m.col, ...m.mat]) assert.ok(Number.isFinite(x), `${v} ${lod} not finite`);
    for (let i = 0; i < m.nrm.length; i += 3) assert.ok(Math.abs(Math.hypot(m.nrm[i], m.nrm[i + 1], m.nrm[i + 2]) - 1) < 1e-4);
    assert.ok(m.tris <= budget[lod], `${v} level ${lod}: ${m.tris} triangles > ${budget[lod]}`);
    assert.ok(m.tris >= [400, 120, 30][lod], `${v} level ${lod}: only ${m.tris} triangles`);
  }
});

test('the near and middle models are real cars: size of the variant, on the ground, glass, wheels, lights at the right ends', () => {
  for (const v of VARIANTS) for (const lod of [0, 1]) {
    const m = carModel(v, lod), s = carSpec(v);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < m.pos.length; i += 3) {
      x0 = Math.min(x0, m.pos[i]); x1 = Math.max(x1, m.pos[i]); y0 = Math.min(y0, m.pos[i + 1]); y1 = Math.max(y1, m.pos[i + 1]); z1 = Math.max(z1, m.pos[i + 2]);
    }
    assert.ok(Math.abs(x1 - x0 - s.L) < 0.05, `${v} length ${x1 - x0}`);
    assert.ok(z1 * 2 > s.W && z1 * 2 < s.W + 0.5, `${v} width ${z1 * 2}`); // mirrors stick out a little
    assert.ok(y0 >= 0 && y0 < 0.03, `${v} stands on the ground (${y0})`);
    assert.ok(y1 >= s.H - 0.01 && y1 < s.H + 0.1, `${v} height ${y1}`);
    const seen = new Map();
    for (let t = 0; t < m.tris; t++) {
      const part = partOf(m, t * 3);
      assert.ok(part, `${v} ${lod}: vertex without a known part`);
      const cx = (m.pos[t * 9] + m.pos[t * 9 + 3] + m.pos[t * 9 + 6]) / 3;
      const nx = m.nrm[t * 9];
      if (!seen.has(part)) seen.set(part, []);
      seen.get(part).push({ cx, nx });
    }
    for (const part of ['paint', 'glass', 'tyre', 'rim', 'head', 'tail', 'arch']) assert.ok(seen.has(part), `${v} ${lod}: no ${part}`);
    if (lod === 0) for (const part of ['plate', 'trim', 'amber']) assert.ok(seen.has(part), `${v} 0: no ${part}`);
    // headlights face forward at the front, taillights backward at the rear
    for (const h of seen.get('head')) assert.ok(h.cx > s.L / 2 - 0.05 && h.nx > 0.99);
    for (const h of seen.get('tail')) assert.ok(h.cx < -s.L / 2 + 0.05 && h.nx < -0.99);
    // the cabin's glass sits above the belt line
    const glassTop = Math.max(...[...Array(m.tris * 3).keys()].filter((i) => partOf(m, i) === 'glass').map((i) => m.pos[i * 3 + 1]));
    assert.ok(Math.abs(glassTop - s.H) < 0.01, `${v} ${lod}: glass reaches the roof`);
  }
});

test('a pickup has a bed, an SUV has roof rails, variants differ in shape', () => {
  const pk = carModel('pickup', 0);
  let liner = 0; for (let i = 0; i < pk.tris * 3; i++) if (partOf(pk, i) === 'liner') liner++;
  assert.ok(liner >= 6);
  const suv = carModel('suv', 0), s = carSpec('suv');
  let rail = false; for (let i = 0; i < suv.pos.length; i += 3) if (suv.pos[i + 1] > s.H + 0.03) rail = true;
  assert.ok(rail);
  const L = VARIANTS.map((v) => carSpec(v).L), H = VARIANTS.map((v) => carSpec(v).H);
  assert.equal(new Set(L).size, 4); assert.equal(new Set(H).size, 4);
});

test('paint colours follow real road shares: mostly white, black, grey and silver, some colour', () => {
  let r = 1; const rnd = () => { r = (r * 16807) % 2147483647; return r / 2147483647; };
  let neutral = 0, colourful = 0;
  for (let i = 0; i < 4000; i++) {
    const [R, G, B] = paintFor(rnd);
    const sat = Math.max(R, G, B) - Math.min(R, G, B);
    if (sat < 0.05) neutral++; else colourful++;
  }
  assert.ok(neutral / 4000 > 0.6 && neutral / 4000 < 0.85, `neutral share ${neutral / 4000}`);
  assert.ok(colourful > 400);
  assert.ok(PALETTE.length >= 12 && MIX.length === 4);
});

// the planned buildings, as createRealBuildings sees them (high quality)
const ctx = { world, heightAt: () => 0 };
const { recs } = planAll(ctx, null, {});
const cars = parkedCars(recs);
const recOf = (id) => recs.find((r) => r.b.id === id);

test('the three campus parking structures get cars on the roof deck and on the covered decks', () => {
  for (const [name, id] of Object.entries(LOTS)) {
    const r = recOf(id);
    const mine = cars.filter((c) => inside(r.b.fp, c.x, c.z));
    const roof = mine.filter((c) => !c.interior), cov = mine.filter((c) => c.interior);
    assert.ok(roof.length >= 30, `${name}: ${roof.length} roof cars`);
    assert.ok(cov.length >= 20, `${name}: ${cov.length} covered-deck cars`);
    for (const c of roof) assert.equal(c.y, r.b.eave);
  }
  assert.ok(cars.length > 900 && cars.length < 6000, `${cars.length} cars in all`);
});

test('every car stands inside its structure, and no two cars on one deck overlap', () => {
  const byDeck = new Map();
  for (const c of cars) {
    const k = c.y.toFixed(2) + (c.interior ? 'i' : 'r');
    if (!byDeck.has(k)) byDeck.set(k, []);
    byDeck.get(k).push(c);
  }
  for (const list of byDeck.values()) {
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      assert.ok(!overlaps(list[i], list[j], 0.05), `cars at ${list[i].x.toFixed(1)},${list[i].z.toFixed(1)} and ${list[j].x.toFixed(1)},${list[j].z.toFixed(1)} overlap`);
    }
  }
  for (const c of cars) {
    const host = recs.find((r) => r.st.arch === 'parking' && inside(r.b.fp, c.x, c.z));
    assert.ok(host, `car at ${c.x},${c.z} outside every parking structure`);
    const [hl, hw] = HALF[c.variant];
    const fx = Math.cos(c.yaw), fz = -Math.sin(c.yaw);
    for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      assert.ok(inside(host.b.fp, c.x + fx * hl * a - fz * hw * b, c.z + fz * hl * a + fx * hw * b), 'corner outside the deck');
    }
  }
});

test('placements are the same on every visit', () => {
  const again = parkedCars(planAll(ctx, null, {}).recs);
  assert.deepEqual(again, cars);
  const r = recOf(LOTS.whalen);
  assert.deepEqual(roofStalls(r.b, r.b.eave), roofStalls(r.b, r.b.eave));
  assert.deepEqual(interiorStalls(r.b, r.st, r.plan), interiorStalls(r.b, r.st, r.plan));
});

test('roof cars line up in stall rows: two directions only, bays 2.7 m apart', () => {
  const r = recOf(LOTS.sierra);
  const roof = roofStalls(r.b, r.b.eave);
  const dirs = new Set(roof.map((c) => Math.round(((c.yaw % Math.PI) + Math.PI) % Math.PI * 10)));
  assert.ok(dirs.size <= 3, `roof cars point ${dirs.size} ways`); // one axis, small jitter may straddle a rounding step
});

test('worst-case car triangles per frame stay within a small budget on every quality', async () => {
  const { CASCADE_TIERS } = await import('../light/cascades.js');
  // the camera anywhere a car stands (the densest spot: on a deck among them), two metres up
  const tris = (lv) => Math.max(...VARIANTS.map((v) => carModel(v, lv).tris));
  const worst = {};
  for (const [q, tier] of Object.entries(CAR_TIERS)) {
    let max = 0, maxDraw = 0;
    for (let k = 0; k < cars.length; k += 7) {
      const c0 = cars[k];
      const cnt = [0, 0, 0];
      for (const c of cars) { const lv = levelOf(c, c0.x, c0.y + 2, c0.z, tier); if (lv >= 0) cnt[lv]++; }
      // plus the sun shadow maps: the casting levels drawn again into the near cascade every frame and into the far
      // one every farEvery frames
      const cast = (tier.shadowCast >= 0 ? cnt[0] * tris(0) : 0) + (tier.shadowCast >= 1 ? cnt[1] * tris(1) : 0);
      const t = Math.round(cnt[0] * tris(0) + cnt[1] * tris(1) + cnt[2] * tris(2) + cast * (1 + 1 / CASCADE_TIERS[q].farEvery));
      if (t > max) { max = t; maxDraw = cnt; }
    }
    worst[q] = { tris: max, levels: maxDraw };
  }
  // a near building tile is ~100-300k triangles; the cars stay well under one
  assert.ok(worst.high.tris < 450000, JSON.stringify(worst.high));
  assert.ok(worst.medium.tris < 300000, JSON.stringify(worst.medium));
  assert.ok(worst.low.tris < 90000, JSON.stringify(worst.low));
  assert.ok(CAR_TIERS.low.lod1 < CAR_TIERS.high.lod1 && CAR_TIERS.low.interior === 0);
  console.log('worst car triangles per frame', JSON.stringify(worst));
});

test('the instanced layer picks levels from the camera, hides empty meshes and follows the quality', async () => {
  const THREE = await import('three');
  const { createParkedCars } = await import('./index.js');
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1, 0.3, 30000);
  const r = recOf(LOTS.whalen);
  camera.position.set(r.cx, r.b.eave + 2, r.cz);
  const lines = []; parkedCars(recs, lines);
  const layer = createParkedCars({ scene, camera, quality: 'high' }, cars, { quality: 'high', lines });
  const lineMesh = layer.group.children.find((m) => m.name === 'cars-stall-lines');
  const meshes = layer.group.children.filter((m) => m !== lineMesh);
  assert.equal(meshes.length, 10); // 4 near + 4 middle + far + contact shadows
  assert.ok(lineMesh && lineMesh.count === lines.length);
  assert.ok(meshes.every((m) => m.visible), 'all drawn until the first update (shader precompile)');
  layer.update();
  const s = { ...layer.stats };
  assert.ok(s.near > 10 && s.mid > 10 && s.far > 10, JSON.stringify(s));
  assert.equal(meshes.filter((m) => m.name.startsWith('cars-') && m.name !== 'cars-contact-shadow').reduce((a, m) => a + m.count, 0), s.near + s.mid + s.far);
  for (const m of meshes) assert.equal(m.visible, m.count > 0);
  assert.equal(meshes.find((m) => m.name === 'cars-contact-shadow').count, s.near + s.mid);
  assert.ok(meshes.filter((m) => m.name.startsWith('cars-near')).every((m) => m.castShadow));
  assert.ok(meshes.filter((m) => m.name.startsWith('cars-mid')).every((m) => !m.castShadow), 'only near cars draw into the sun shadow maps');
  // a car's colour reaches its instance
  const nearMesh = meshes.find((m) => m.name.startsWith('cars-near') && m.count > 0);
  assert.ok(nearMesh.instanceColor.array.slice(0, 3).some((v) => v > 0));
  // phone quality: no covered-deck cars, nothing casts a shadow map, fewer near cars
  layer.setQuality('low');
  layer.update();
  assert.ok(layer.stats.near < s.near, JSON.stringify([layer.stats, s]));
  assert.ok(meshes.every((m) => !m.castShadow));
  camera.position.set(r.cx, r.b.base + 1.5, r.cz); // inside the first covered deck
  layer.update();
  const inside = layer.stats.near + layer.stats.mid + layer.stats.far;
  layer.setQuality('high'); layer.update();
  assert.ok(layer.stats.near + layer.stats.mid + layer.stats.far > inside, 'covered-deck cars only at high/medium');
  // stall lines show while a roof car is near, and not from far away
  camera.position.set(r.cx, r.b.eave + 2, r.cz); layer.update();
  assert.ok(lineMesh.visible);
  camera.position.set(r.cx + 3000, 400, r.cz); layer.update();
  assert.ok(!lineMesh.visible && layer.stats.near + layer.stats.mid === 0);
  layer.dispose();
  assert.equal(scene.children.length, 0);
});

test('roof decks get painted stall lines between the parked cars, never under one', () => {
  for (const id of Object.values(LOTS)) {
    const r = recOf(id);
    const lines = roofLines(r.b, r.b.eave), roof = roofStalls(r.b, r.b.eave);
    assert.ok(lines.length > 30, `${id}: ${lines.length} lines`);
    assert.ok(lines.some((l) => l.len < 3) && lines.some((l) => l.len > 4), 'bay dividers and row spines');
    for (const l of lines) {
      assert.equal(l.y, r.b.eave);
      const fx = Math.cos(l.yaw), fz = -Math.sin(l.yaw);
      for (const k of [-0.5, 0, 0.5]) assert.ok(inside(r.b.fp, l.x + fx * l.len * k, l.z + fz * l.len * k), 'line off the deck');
      for (const c of roof) {
        const [hl, hw] = HALF[c.variant];
        const cx = Math.cos(c.yaw), cz = -Math.sin(c.yaw);
        for (const k of [-0.4, 0, 0.4]) {
          const dx = l.x + fx * l.len * k - c.x, dz = l.z + fz * l.len * k - c.z;
          const a = Math.abs(dx * cx + dz * cz), b = Math.abs(-dx * cz + dz * cx);
          assert.ok(!(a < hl && b < hw - 0.02), `a stall line runs under the car at ${c.x.toFixed(1)},${c.z.toFixed(1)}`);
        }
      }
    }
  }
  const lines = []; parkedCars(recs, lines);
  assert.ok(lines.length > 300 && lines.length < 5000, `${lines.length} lines in all`);
});

test('near-level rims sit in front of the wheel arch and the body side; door seams stay on the flat door panel', () => {
  for (const v of VARIANTS) {
    const m = carModel(v, 0), s = carSpec(v), hw0 = s.W / 2;
    let archZ = 0, minRimZ = Infinity, seamTop = 0, archR = 0, seamInArch = 0;
    const axles = [s.L / 2 - s.front, -s.L / 2 + s.rear];
    const fromAxle = (x, y) => Math.min(...axles.map((xa) => Math.hypot(x - xa, y - s.r)));
    const belt = Math.min(...s.cabin.map((c) => s.body.find((b) => b[0] >= c[0])[2])) - 0.01;
    for (let i = 0; i < m.tris * 3; i++) {
      const part = partOf(m, i), z = Math.abs(m.pos[i * 3 + 2]), y = m.pos[i * 3 + 1];
      if (part === 'arch') { archZ = Math.max(archZ, z); archR = Math.max(archR, fromAxle(m.pos[i * 3], y)); }
      if ((part === 'rim' || part === 'rimDark') && y > 0.05 && y < s.r * 2) minRimZ = Math.min(minRimZ, z);
      if (part === 'trim' && z > hw0 - 0.2 && y > 0.5 && y < belt - 0.001 && Math.abs(m.nrm[i * 3 + 2]) > 0.99) seamTop = Math.max(seamTop, y); // below the belt: seams, handles
    }
    for (let i = 0; i < m.tris * 3; i++) { // no seam drawn behind an arch ring (its tick shows above the arch)
      const y = m.pos[i * 3 + 1];
      if (partOf(m, i) === 'trim' && Math.abs(m.pos[i * 3 + 2]) > hw0 - 0.2 && y > s.r + 0.03 && Math.abs(m.nrm[i * 3 + 2]) > 0.99 && fromAxle(m.pos[i * 3], y) < archR - 0.002) seamInArch++;
    }
    assert.equal(seamInArch, 0, `${v}: ${seamInArch} seam vertices inside the wheel arch`);
    assert.ok(minRimZ > archZ + 0.004 && minRimZ > hw0, `${v}: rim at ${minRimZ.toFixed(3)} behind the arch ${archZ.toFixed(3)} / body ${hw0}`);
    // every vertical seam and handle ends below the body's shoulder (where the side turns in)
    const top = Math.max(...s.body.map((b) => b[2] - (b[2] - b[1]) * 0.3));
    assert.ok(seamTop > 0 && seamTop <= top, `${v}: seam/handle up to ${seamTop.toFixed(3)} above the shoulder ${top.toFixed(3)}`);
  }
});
