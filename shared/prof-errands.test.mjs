// Verification tests for professor campus placements, bound quest items, daily errand rotation,
// protocol validation, and Quad Hub vacated spots (docs/designs/professor-errands.md).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildWalkGraph, findWalkRoute } from '../src/mmo/guide/path.js';
import { loadYearCampus, distToFootprint } from '../server/year/campus.js';
import { itemById, isTradeable, stackSize, ITEMS } from './econ.js';
import { ERRAND_ITEMS, ERRAND_ITEM_IDS, errandItemById, isErrandItem } from './econ-errands.js';
import { KINDS } from './hunt.js';
import { DEPARTMENT_IDS } from './academics.js';
import {
  ALL_ERRANDS, ERRAND_BOOK_CHANCE_BPS, ERRAND_BRING_QTY, ERRAND_DESTINATIONS, ERRAND_MAX_ACTIVE,
  ERRAND_MIN_ROUTE_M, ERRAND_MSG, ERRAND_PAID_WB_PER_DAY, ERRAND_SLOTS_PER_PROF, ERRAND_WB_PER_ERRAND,
  PROF_CAMPUS_SPOTS, PROF_ERRAND_POOL, PROF_IDS, dailyErrandsFor, errandById, isProfessorId,
  profSpotById, validErrandFrame, validErrandReq, xpForDistance,
} from './prof-errands.js';
import {
  HUB_FREE_SPOTS, HUB_PEOPLE, HUB_STALLS, HUB_STRINGS, hubSpots, quadOutline, quadPeople,
  quadStalls, quadStrings,
} from './quad-hub.js';

const world = JSON.parse(readFileSync(new URL('../public/data/world.json', import.meta.url), 'utf8'));
const campus = loadYearCampus(world);
const ring = quadOutline(world);
const byId = new Map((world.buildings || []).filter((b) => b?.id && b.fp?.length >= 3).map((b) => [b.id, b]));
const allBuildings = [...byId.values()];
const waterRings = (world.areas || []).filter((a) => a?.kind === 'water' && a.ring?.length >= 3).map((a) => a.ring);
const commonHuntIds = new Set(KINDS.filter((k) => k.tier === 'common').map((k) => k.id));

test('all 5 professors stand on walkable ground outside real campus LiDAR buildings and are reachable from The Quad', () => {
  assert.equal(PROF_CAMPUS_SPOTS.length, 5);
  assert.equal(new Set(PROF_IDS).size, 5);
  const quad = world.places.find((p) => p.name === 'The Quad');
  assert.ok(quad, 'The Quad exists');
  const walkGraph = buildWalkGraph(world, { avoidObstacles: true });

  for (const p of PROF_CAMPUS_SPOTS) {
    assert.equal(isProfessorId(p.id), true, p.id);
    assert.equal(profSpotById(p.id), p);
    for (const d of p.depts) assert.ok(DEPARTMENT_IDS.includes(d), `${p.id} dept ${d}`);

    const b = byId.get(p.buildingRef);
    assert.ok(b, `${p.id} buildingRef ${p.buildingRef} exists in world.json`);
    assert.equal(b.campus, true, `${p.id} building must have campus:true`);
    assert.equal(b.h, 'lidar', `${p.id} building must have LiDAR height`);
    assert.ok(campus.placeByName.has(p.placeName.toLowerCase()), `${p.id} placeName ${p.placeName} in campus`);

    const distOwn = distToFootprint(b.fp, p.x, p.z);
    assert.ok(distOwn >= 3.0 && distOwn <= 5.5, `${p.id} dist to own building ${distOwn.toFixed(2)} m`);

    let minOther = Infinity;
    for (const ob of allBuildings) {
      if (ob.id === b.id) continue;
      const d = distToFootprint(ob.fp, p.x, p.z);
      if (d < minOther) minOther = d;
    }
    assert.ok(minOther >= 15.0, `${p.id} dist to nearest other building ${minOther.toFixed(2)} m >= 15 m`);

    for (const wRing of waterRings) {
      assert.ok(distToFootprint(wRing, p.x, p.z) >= 5.0, `${p.id} clear of water`);
    }

    const route = findWalkRoute(walkGraph, { x: quad.x, z: quad.z }, { x: p.x, z: p.z }, { strictWalkable: true });
    assert.equal(route.mode, 'walk', `${p.id} strictly walkable from The Quad`);
    assert.ok(route.pts.length >= 2);
  }
});

test('all errand destinations exist in world.json and campus.placeByName', () => {
  assert.ok(ERRAND_DESTINATIONS.length >= 12);
  for (const d of ERRAND_DESTINATIONS) {
    const pl = campus.placeByName.get(d.place.toLowerCase());
    assert.ok(pl, `destination ${d.place} exists in campus`);
    if (d.buildingRef) assert.ok(byId.has(d.buildingRef), `destination buildingRef ${d.buildingRef} exists`);
  }
});

test('bound quest items are registered in shared/econ.js and never tradeable or stackable', () => {
  assert.ok(ERRAND_ITEMS.length >= 20);
  assert.equal(new Set(ERRAND_ITEM_IDS).size, ERRAND_ITEMS.length);
  for (const it of ERRAND_ITEMS) {
    assert.equal(it.category, 'quest');
    assert.equal(it.stack, 1);
    assert.equal(it.tradeable, false);
    assert.equal(it.errandItem, true);
    assert.equal(isErrandItem(it.id), true);
    assert.equal(errandItemById(it.id), it);
    assert.equal(itemById(it.id), it, `${it.id} registered in shared/econ.js ITEMS`);
    assert.equal(isTradeable(it.id), false);
    assert.equal(stackSize(it.id), 1);
  }
  assert.ok(ITEMS.includes(ERRAND_ITEMS[0]));
  assert.equal(isErrandItem('book.cse'), false);
  assert.equal(isErrandItem(null), false);
});

test('every errand route respects >= 150 m distance rule, valid items/finds, and XP tiers', () => {
  assert.equal(ERRAND_PAID_WB_PER_DAY, 3);
  assert.equal(ERRAND_WB_PER_ERRAND, 5);
  assert.equal(ERRAND_PAID_WB_PER_DAY * ERRAND_WB_PER_ERRAND, 15, '+15 WB/day max');
  assert.ok(ERRAND_BOOK_CHANCE_BPS === 2500 || ERRAND_BOOK_CHANCE_BPS === 1500);
  assert.equal(ERRAND_SLOTS_PER_PROF, 3);
  assert.equal(ERRAND_MAX_ACTIVE, 3);

  const ids = new Set();
  const usedItems = new Set();
  for (const e of ALL_ERRANDS) {
    assert.ok(!ids.has(e.id), `duplicate errand id ${e.id}`);
    ids.add(e.id);
    assert.equal(errandById(e.id), e);
    assert.ok(isProfessorId(e.profId), `valid profId on ${e.id}`);
    const from = profSpotById(e.profId);

    if (e.kind === 'deliver_prof') {
      assert.ok(isProfessorId(e.targetProfId) && e.targetProfId !== e.profId);
      const to = profSpotById(e.targetProfId);
      const realDist = Math.hypot(to.x - from.x, to.z - from.z);
      assert.ok(realDist >= ERRAND_MIN_ROUTE_M, `${e.id} dist ${realDist.toFixed(1)} m >= ${ERRAND_MIN_ROUTE_M}`);
      assert.ok(isErrandItem(e.itemKind), `${e.id} valid itemKind ${e.itemKind}`);
      assert.ok(!usedItems.has(e.itemKind), `unique itemKind ${e.itemKind}`);
      usedItems.add(e.itemKind);
    } else if (e.kind === 'deliver_place') {
      const realDist = Math.hypot(e.destX - from.x, e.destZ - from.z);
      assert.ok(realDist >= ERRAND_MIN_ROUTE_M, `${e.id} dist ${realDist.toFixed(1)} m >= ${ERRAND_MIN_ROUTE_M}`);
      assert.ok(isErrandItem(e.itemKind), `${e.id} valid itemKind ${e.itemKind}`);
      assert.ok(!usedItems.has(e.itemKind), `unique itemKind ${e.itemKind}`);
      usedItems.add(e.itemKind);
      assert.ok(campus.placeByName.has(e.destPlace.toLowerCase()), `${e.id} destPlace ${e.destPlace}`);
    } else if (e.kind === 'check') {
      const realDist = Math.hypot(e.destX - from.x, e.destZ - from.z);
      assert.ok(realDist >= ERRAND_MIN_ROUTE_M, `${e.id} dist ${realDist.toFixed(1)} m >= ${ERRAND_MIN_ROUTE_M}`);
      assert.equal(e.itemKind, null);
      assert.ok(campus.placeByName.has(e.destPlace.toLowerCase()), `${e.id} destPlace ${e.destPlace}`);
    } else if (e.kind === 'bring') {
      assert.ok(commonHuntIds.has(e.findKind), `${e.id} common find ${e.findKind}`);
      assert.equal(e.findNeed, ERRAND_BRING_QTY);
      assert.equal(e.itemKind, null);
    } else {
      assert.fail(`unknown kind ${e.kind}`);
    }
    assert.equal(e.xp, xpForDistance(e.distanceM, e.kind));
  }
  assert.equal(usedItems.size, ERRAND_ITEMS.length, 'every defined quest item is referenced by a delivery errand');
});

test('dailyErrandsFor is deterministic, varies across days, and handles huntEnabled=false fallback', () => {
  for (const profId of PROF_IDS) {
    assert.ok(PROF_ERRAND_POOL[profId].deliver_prof.length >= 3);
    const seenIds = new Set();
    const seenS1Kinds = new Set();
    for (let d = 1; d <= 30; d++) {
      const dayKey = `2026-12-${String(d).padStart(2, '0')}`;
      const a = dailyErrandsFor(profId, dayKey, { huntEnabled: true });
      const b = dailyErrandsFor(profId, dayKey, { huntEnabled: true });
      assert.deepEqual(a, b, 'deterministic for same profId and dayKey');
      assert.equal(a.length, 3);
      assert.equal(a[0].slot, 0);
      assert.equal(a[1].slot, 1);
      assert.equal(a[2].slot, 2);
      assert.equal(a[0].kind, 'deliver_prof');
      assert.ok(a[1].kind === 'deliver_place' || a[1].kind === 'check');
      assert.equal(a[2].kind, 'bring');
      seenS1Kinds.add(a[1].kind);
      for (const e of a) seenIds.add(e.id);

      const noHunt = dailyErrandsFor(profId, dayKey, { huntEnabled: false });
      assert.equal(noHunt.length, 3);
      assert.equal(noHunt[2].kind, 'deliver_prof');
      assert.notEqual(noHunt[2].id, noHunt[0].id, 'fallback slot 2 differs from slot 0');
    }
    assert.equal(seenS1Kinds.size, 2, `${profId} slot 1 alternates deliver_place and check across days`);
    assert.ok(seenIds.size >= 5, `${profId} rotates across errands over 30 days`);
  }
  assert.deepEqual(dailyErrandsFor('unknown', '2026-12-09'), []);
  assert.deepEqual(dailyErrandsFor('hub-prof-eng', 'bad-day'), []);
});

test('validErrandFrame enforces exact keys and strict value validation', () => {
  assert.equal(validErrandReq('abcd1234'), true);
  assert.equal(validErrandReq('short'), false);
  assert.equal(validErrandReq('x'.repeat(29)), false);
  assert.equal(validErrandReq('bad:colon1'), false);

  assert.deepEqual(validErrandFrame({ t: ERRAND_MSG.hello }), { t: 'errand_hello' });
  assert.equal(validErrandFrame({ t: 'errand_hello', extra: 1 }), null);

  const accept = { t: 'errand_accept', req: 'req_123456', profId: 'hub-prof-eng', slot: 0, day: '2026-12-09', errandId: 'eng-dp-noor' };
  assert.deepEqual(validErrandFrame(accept), accept);
  assert.equal(validErrandFrame({ ...accept, slot: 3 }), null);
  assert.equal(validErrandFrame({ ...accept, day: '2026-12-9' }), null);
  assert.equal(validErrandFrame({ ...accept, errandId: 'nope' }), null);
  assert.equal(validErrandFrame({ ...accept, extra: true }), null);

  const handin = { t: 'errand_handin', req: 'req_654321', profId: 'hub-prof-life', giverId: 'hub-prof-eng', errandId: 'eng-dp-noor' };
  assert.deepEqual(validErrandFrame(handin), handin);
  assert.equal(validErrandFrame({ ...handin, giverId: 'hub-market' }), null);

  const abandon = { t: 'errand_abandon', req: 'req_abcdef', profId: 'hub-prof-sci' };
  assert.deepEqual(validErrandFrame(abandon), abandon);
  assert.equal(validErrandFrame({ ...abandon, profId: 'hub-brooms' }), null);
});

test('Quad Hub helpers keep release-82 frozen objects when profErrands:false and vacate FACULTY stalls when profErrands:true', () => {
  assert.equal(quadStalls(), HUB_STALLS);
  assert.equal(quadStalls({ profErrands: false }), HUB_STALLS);
  assert.equal(quadPeople(), HUB_PEOPLE);
  assert.equal(quadPeople({ profErrands: false }), HUB_PEOPLE);
  assert.equal(quadStrings(), HUB_STRINGS);
  assert.equal(quadStrings({ profErrands: false }), HUB_STRINGS);

  assert.equal(HUB_FREE_SPOTS.length, 2);
  assert.deepEqual(HUB_FREE_SPOTS.map((s) => s.id), ['faculty-west', 'faculty-south']);
  assert.deepEqual(HUB_FREE_SPOTS.map((s) => s.deg), [249, 291]);

  const stallsOn = quadStalls({ profErrands: true });
  assert.equal(stallsOn.length, HUB_STALLS.length - 2);
  assert.ok(stallsOn.every((s) => s.kind !== 'faculty'));

  const peopleOn = quadPeople({ profErrands: true });
  assert.equal(Object.keys(peopleOn).length, Object.keys(HUB_PEOPLE).length - 5);
  for (const pid of PROF_IDS) assert.equal(pid in peopleOn, false, `${pid} removed from Quad`);
  for (const keep of ['hub-market', 'hub-reader', 'hub-outfits', 'hub-brooms', 'jcsu-barista', 'psac-academic-advisor']) {
    assert.ok(keep in peopleOn, `${keep} stays on Quad`);
  }

  const stringsOn = quadStrings({ profErrands: true });
  assert.equal(stringsOn.length, HUB_STRINGS.length - 5, '2 tree->faculty + 3 faculty ring arcs omitted');

  const spotsOff = hubSpots(ring);
  const spotsOn = hubSpots(ring, { profErrands: true });
  assert.equal(spotsOff.size, 19);
  assert.equal(spotsOn.size, 14);
  for (const pid of PROF_IDS) {
    assert.equal(spotsOff.has(pid), true);
    assert.equal(spotsOn.has(pid), false);
  }
});
