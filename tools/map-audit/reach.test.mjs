// node --test tools/map-audit/reach.test.mjs
// Geometry audit for the default hunt seed, First Year (August and September),
// and landmark discovery. It samples dry walking routes using client terrain
// and colliders, including the plaza and parking well trunks. Dawn timing,
// network pickup state, and geometry without runtime colliders are outside it.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import test from 'node:test';
import * as THREE from 'three';
import { buildSpots } from '../../server/hunt/spots.js';
import { PICK_VREACH_M } from '../../server/hunt/index.js';
import { PICK_REACH_M } from '../../shared/hunt.js';
import { PALETTE } from '../../src/atmosphere/palette.js';
import { Collision } from '../../src/engine/collision.js';
import { Engine } from '../../src/engine/engine.js';
import { LANDMARKS } from '../../src/landmarks/index.js';
import { Controller } from '../../src/player/controller.js';
import { LANDMARKS_A } from '../../src/real/landmarks/a/index.js';
import { createT3bLandmarks } from '../../src/real/landmarks/b/landmarks.js';
import { createHallRealmLandmarks } from '../../src/realm/p2/landmarks-halls.js';
import { createHeroRealmLandmarks } from '../../src/realm/p2/landmarks-hero.js';
import { createBridgeStructures } from '../../src/world/bridges.js';
import { SurfaceIndex, intersectsPickup } from './surfaces.mjs';
import { septemberTargets, septemberData } from '../../src/year/september/chapter.js';
import { inside } from '../../src/world/roads.js';
import { placementSurface } from '../../src/world/placement.js';
import { roofModel } from '../../src/world/buildings.js';
import { loadWorld, makeHeightAt } from '../../src/world/data.js';
import { registerTreeColliders } from '../../src/world/tree-colliders.js';
import { chapterData, colleges, createChapter, halls } from '../../src/year/chapter/index.js';
import { bbox, centre, grow } from '../../src/year/chapter/geometry.js';
import { seasonSeeds } from './season-seeds.mjs';
import { walkableComponent } from './reach-grid.mjs';

async function loadFixture() {
  // Run the same placement pass that fills world.treeWells during game load.
  const fetchOriginal = globalThis.fetch;
  globalThis.fetch = async (url) => new Response(readFileSync(new URL(`../../public/data/${basename(url)}`, import.meta.url)));
  try {
    return await loadWorld(() => {});
  } finally {
    globalThis.fetch = fetchOriginal;
  }
}
const { world, terrain, far, treesBuf } = await loadFixture();
const heightAt = makeHeightAt(terrain, far);
const buildings = new Map(world.buildings.map((b) => [b.id, b]));
const waters = world.areas.filter((a) => a.kind === 'water').map((a) => ({ ...a, box: bbox(a.ring) }));
const findPlace = (text) => {
  const query = text.toLowerCase();
  return world.places.find((p) => p.name.toLowerCase() === query)
    || world.places.find((p) => p.name.toLowerCase().includes(query));
};
const waterMap = { world, _water: waters.map(({ ring, holes, box }) => ({
  ring, holes: holes || [], bb: [box.minx, box.minz, box.maxx, box.maxz],
})) };
Engine.prototype.buildWaterMask.call(waterMap);
const waterAt = Engine.prototype.waterAt.bind(waterMap);
const circleBox = (x, z, r) => ({ minx: x - r, minz: z - r, maxx: x + r, maxz: z + r });

function realLandmarks() {
  const landmarks = new Map([...LANDMARKS, ...LANDMARKS_A, ...createT3bLandmarks(null)].map((L) => [L.id, L]));
  return [...landmarks.values()];
}

function realmLandmarks() {
  const material = new THREE.MeshStandardMaterial();
  return [...createHeroRealmLandmarks(material, []), ...createHallRealmLandmarks(material)];
}

function collisionWorld(landmarks) {
  const collision = new Collision();
  const ctx = {
    THREE, world, heightAt, findPlace, waterAt, palette: PALETTE, materials: {}, config: {},
    quality: 'high', isMobile: false, building: (id) => buildings.get(id),
    addCollider: (collider) => collision.add(collider),
  };
  const hidden = new Set();
  const keep = new Set();
  const targets = landmarks.map((L) => {
    // Follow Engine.load for the building replacements and discovery region.
    const ids = new Set((L.replaces || []).filter((id) => buildings.has(id)));
    if (L.find?.name) {
      for (const b of world.buildings) {
        if (b.name?.toLowerCase() === L.find.name.toLowerCase()) ids.add(b.id);
      }
    }
    assert.ok(L.build(ctx), `could not build landmark ${L.id}`);
    for (const id of ids) {
      hidden.add(id);
      if (L.keepCollider !== false) keep.add(id);
    }
    const b = buildings.get(ids.values().next().value);
    if (b) {
      const box = bbox(b.fp);
      return { id: L.id, ...centre(box), r: Math.hypot(box.maxx - box.minx, box.maxz - box.minz) * 0.375 + 15 };
    }
    const place = findPlace(L.name) || (L.find?.name && findPlace(L.find.name));
    assert.ok(place, `landmark ${L.id} has no discovery location`);
    return { id: L.id, x: place.x, z: place.z, r: 25 };
  });
  for (const b of world.buildings) {
    if (hidden.has(b.id) && !keep.has(b.id)) continue;
    const y1 = roofModel(b).regions ? (b.eave + b.top) / 2 : b.eave;
    collision.add({ type: 'poly', pts: b.fp, y0: b.base - 2, y1, id: b.id });
  }
  const beforeTrees = collision.list.length;
  registerTreeColliders(ctx);
  const treeCount = collision.list.length - beforeTrees;
  assert.equal(treeCount, world.treeWells?.length ?? 0, 'one client trunk collider per well');
  return { ctx, collision, targets, treeCount };
}

function yearTargets(engine) {
  const result = [];
  for (const hall of halls) {
    const chapter = createChapter(engine, { hall: hall.id, college: colleges[0].id });
    result.push({ ...chapter.door, id: `door:${hall.id}`, door: true });
  }
  for (const college of colleges) {
    const chapter = createChapter(engine, { hall: halls[0].id, college: college.id });
    for (const [i, tick] of chapterData.ticks.entries()) {
      if (college !== colleges[0] && tick.id !== 'college') continue;
      const target = chapter.target(i);
      const suffix = tick.id === 'college' ? `:${college.id}` : '';
      const placeName = tick.id === 'college' ? chapterData.colleges.find((c) => c.id === college.id).place : tick.place;
      const place = findPlace(placeName);
      let box;
      if (tick.rule.type === 'circle') box = circleBox(target.x, target.z, tick.rule.inside);
      else if (tick.rule.type === 'box') box = grow(bbox(buildings.get(place.ref).fp), tick.rule.grow);
      else if (tick.rule.type === 'water') {
        const shore = waters.filter((a) => a.id === place.ref || a.name === placeName).flatMap((a) => a.ring);
        box = grow(bbox(shore), tick.rule.within);
      } else throw new Error(`unknown First Year target rule ${tick.rule.type}`);
      result.push({ ...target, id: target.id + suffix, measure: (x, z) => chapter.measure(i, x, z), box });
    }
  }
  for (const college of colleges) {
    const targets = septemberTargets(world, college.id);
    for (const [i, target] of targets.entries()) {
      if (college !== colleges[0] && target.id !== 'college') continue;
      const rule = septemberData.ticks[i].rule;
      const box = rule.type === 'circle' ? circleBox(target.x, target.z, rule.inside)
        : grow(bbox(buildings.get(target.ref).fp), rule.grow);
      result.push({ ...target, id: 'september:' + target.id + (i === 0 ? ':' + college.id : ''), box });
    }
  }
  return result;
}

function searchBounds(points) {
  // Allow detours off campus around perimeter buildings without searching the
  // entire Truckee Meadows. Include every target, including off-campus halls.
  const box = grow(bbox([...world.meta.campus, ...points.map(({ x, z }) => [x, z])]), 64);
  const { minX, minZ, maxX, maxZ } = world.meta.bounds;
  return {
    minx: Math.max(Math.floor(box.minx), minX + 3),
    minz: Math.max(Math.floor(box.minz), minZ + 3),
    maxx: Math.min(Math.ceil(box.maxx), maxX - 3),
    maxz: Math.min(Math.ceil(box.maxz), maxZ - 3),
  };
}

const spots = buildSpots().spots;
const routeSpots = process.env.MAP_AUDIT_ALL_SEASONS === '1'
  ? seasonSeeds.flatMap(seed => buildSpots({ seed }).spots.map(s => ({ ...s, id: seed + '/' + s.id })))
  : spots;
test('the published hunt keeps every default-seed spot at its baseline position', () => {
  const coords = spots.map(({ id, x, y, z }) => [id, x, y, z]);
  // Independent replay of 1206a3181da9269d7c767652515ad30e5ef29c4a.
  assert.equal(createHash('sha256').update(JSON.stringify(coords)).digest('hex'),
    'b874282168ddc1a9437d4938560c59df6e4202f0440c12ad7e9f4cbb9b97bda4');
});
test('campus retains the survey canopy and each paved stem has a planting well', () => {
  const raw = readFileSync(new URL('../../public/data/trees.bin', import.meta.url));
  const stride = world.meta.trees.stride;
  const moves = new Map(world.treeSites.moves.map(([i, dx, dz]) => [i, [dx, dz]]));
  const rendered = Buffer.from(treesBuf);
  const stems = new Set();
  const wells = new Set(world.treeWells.map(w => [w.x, w.z].join(',')));
  const surface = placementSurface(world);
  for (let o = 0; o < rendered.length; o += stride) {
    stems.add(rendered.toString('hex', o, o + stride));
    const x = rendered.readInt16LE(o) / 10, z = rendered.readInt16LE(o + 2) / 10;
    const kind = surface(x, z)?.kind;
    if (kind) assert.ok(['paved', 'parking'].includes(kind) && wells.has([x, z].join(',')), `stem on ${kind} at ${x},${z}`);
  }
  let missing = 0;
  for (let i = 0, o = 0; o < raw.length; i++, o += stride) {
    const x = raw.readInt16LE(o), z = raw.readInt16LE(o + 2);
    if (!inside(world.meta.campus, x / 10, z / 10)) continue;
    const expected = Buffer.from(raw.subarray(o, o + stride));
    const [dx, dz] = moves.get(i) ?? [0, 0];
    assert.ok(Math.hypot(dx, dz) <= 40, `overlong shift at record ${i}`);
    expected.writeInt16LE(x + dx, 0);
    expected.writeInt16LE(z + dz, 2);
    if (!stems.has(expected.toString('hex'))) missing++;
  }
  assert.ok(missing <= 80, `${missing} missing campus survey trees`);
  for (const id of ['r5295042', 'r5295044']) {
    const plaza = world.areas.find(a => a.id === id);
    assert.ok(world.treeWells.some(w => inside(plaza.ring, w.x, w.z)), `empty plaza planter ${id}`);
  }
});
test('the rendered bridge structures leave the published pickups clear', () => {
  const mesh = createBridgeStructures({ world, heightAt, scene: new THREE.Scene() });
  const surface = new SurfaceIndex([mesh]);
  assert.deepEqual(spots.filter((p) => intersectsPickup(surface, p)).map((p) => p.id), []);
});
test('the walking grid blocks a thin wall and follows consecutive steps', () => {
  const ctx = { heightAt: () => 0 };
  const start = { x: 0, y: 0, z: 0 };
  const bounds = { minx: 0, minz: 0, maxx: 2, maxz: 0 };
  const destination = { minx: 2, minz: 0, maxx: 2, maxz: 0 };
  const collision = new Collision();
  const controller = new Controller(ctx, collision);
  const component = () => walkableComponent({ controller, waterAt: () => false, bounds, start });
  collision.add({ type: 'box', x: 1, z: 0, w: 0.1, d: 2, y0: 0, y1: 2 });
  assert.equal(component().find(destination, () => true), null);

  controller.col = new Collision();
  controller.col.add({ type: 'box', x: 1.1, z: 0, w: 0.8, d: 2, y0: 0, y1: 0.4 });
  controller.col.add({ type: 'box', x: 2, z: 0, w: 1, d: 2, y0: 0, y1: 0.8 });
  assert.deepEqual(component().find(destination, () => true), { x: 2, y: 0.8, z: 0 });
});

test('walking routes detour around solid well trunks and cross their soil rings', () => {
  const well = { x: 1, z: 0, radius: 1.8, trunkRadius: 0.15 };
  const collision = new Collision();
  const ctx = { world: { treeWells: [well] }, heightAt: () => 10, addCollider: (c) => collision.add(c) };
  registerTreeColliders(ctx);
  assert.equal(collision.list.length, 1);
  assert.equal(collision.list[0].r, well.trunkRadius);
  assert.equal(collision.topUnder(well.x, well.z, 10.55), -Infinity);
  const controller = new Controller(ctx, collision);
  const start = { x: 0, y: 10, z: 0 };
  const bounds = { minx: 0, minz: 0, maxx: 2, maxz: 0 };
  const destination = { minx: 2, minz: 0, maxx: 2, maxz: 0 };
  const component = (maxz) => walkableComponent({ controller, waterAt: () => false, bounds: { ...bounds, maxz }, start });
  assert.equal(component(0).find(destination, () => true), null, 'the direct path goes through the trunk');
  assert.deepEqual(component(2).find(destination, () => true), { x: 2, y: 10, z: 0 });
});

for (const [skin, landmarks] of [['classic', () => LANDMARKS], ['real', realLandmarks], ['realm', realmLandmarks]]) {
  test(`${skin}: hunt, First Year and landmarks are reachable on foot`, () => {
    const { ctx, collision, targets, treeCount } = collisionWorld(landmarks());
    const controller = new Controller(ctx, collision);
    const year = yearTargets({ ctx, collision });
    // Building stops are the entrance on walkable ground (wave 3B), not the roof centre.
    // The August lake stop is the shore point, so this hash moves with it.
    const locations = [
      year.map(({ id, x, z, box }) => [id, x, z, box]),
      targets.map(({ id, x, z, r }) => [id, x, z, r]),
    ];
    const expected = skin === 'real'
      ? '42fc18223d23034050b91f666eccf6cf84ced1e97e498f7bfe9c0851eab98e9a'
      : '3f32eb50a5bf1c186dff153b66c837998a8d9435c22db89b752f26a504611164';
    assert.equal(createHash('sha256').update(JSON.stringify(locations)).digest('hex'), expected,
      'First Year stops, hall doors or landmark discovery regions moved');
    const bounds = searchBounds([...routeSpots, ...year, ...targets]);
    const spawn = findPlace('The Quad');
    assert.ok(spawn, 'The Quad spawn is missing');
    controller.place(spawn.x, spawn.z);
    const component = walkableComponent({ controller, waterAt, bounds, start: controller });
    const failed = [];
    function check(group, point, found) {
      if (!found) {
        const y = point.y === undefined ? '' : `, y=${point.y}`;
        failed.push(`${group} ${point.id} (x=${point.x}, z=${point.z}${y})`);
      }
    }

    for (const spot of routeSpots) {
      const near = component.find(circleBox(spot.x, spot.z, PICK_REACH_M), (x, y, z) =>
        Math.hypot(x - spot.x, z - spot.z) <= PICK_REACH_M && Math.abs(y - spot.y) <= PICK_VREACH_M);
      check('hunt', spot, near);
    }
    for (const target of year) {
      // Use the actual chapter's resolved door and arrival predicate.
      if (target.door) {
        controller.place(target.x, target.z);
        check('First Year', target, component.connects(controller));
        continue;
      }
      const inside = component.find(target.box, (x, _y, z) => target.measure(x, z).inside);
      const outside = component.find(bounds, (x, _y, z) => target.measure(x, z).outside);
      check(target.id.startsWith('september:') ? 'September' : 'First Year', target, inside && outside);
    }
    for (const target of targets) {
      const near = component.find(circleBox(target.x, target.z, target.r), (x, _y, z) =>
        Math.hypot(x - target.x, z - target.z) < target.r);
      check('landmark', target, near);
    }
    const septemberCount = year.filter(({ id }) => id.startsWith('september:')).length;
    const augustCount = year.length - halls.length - septemberCount;
    console.log(`${skin}: ${treeCount} solid well trunks; checked ${routeSpots.length} hunt spots, ${augustCount} August targets, ${septemberCount} September targets, ${halls.length} hall doors, and ${targets.length} landmarks`);
    assert.deepEqual(failed, [], 'No sampled dry walking route from The Quad for these targets');
  });
}
