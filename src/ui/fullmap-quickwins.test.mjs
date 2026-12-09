// Quick win #9 tests: campus-first place ordering & off-campus collapse (places.js partitioning, run on
// public/data/world.json) and the tighter phone zoom of the full map.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  isCampusPlace, isClassPlace, orderMapPlaces, partitionSearchRows, placeTier, prepSearch, runSearchRowsScored,
} from './places.js';
import { defaultMapScale } from './fullmap.js';
import { DEPARTMENTS } from '../../shared/academics.js';
import { norm } from './util.js';

const world = JSON.parse(fs.readFileSync(new URL('../../public/data/world.json', import.meta.url), 'utf8'));
const places = world.places.filter((p) => p && p.name);
const byId = new Map(world.buildings.map((b) => [b.id, { id: b.id, name: b.name, campus: !!b.campus }]));
const deptNames = new Set(DEPARTMENTS.flatMap((d) => [d.place, d.building].filter(Boolean)).map((n) => norm(n)));
const deptRefs = new Set(DEPARTMENTS.map((d) => d.buildingRef).filter(Boolean));

function pointInPoly(ring, x, z) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], zi = ring[i][1], xj = ring[j][0], zj = ring[j][1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

const baseCtx = { campusPoly: world.meta.campus, buildingsById: byId, departmentPlaces: deptNames, departmentRefs: deptRefs, activeQuestPlace: null };
const byName = (n) => places.find((p) => p.name === n);

test('tiers: landmarks and department buildings are campus (tier 1), campus polygon tier 2, off-campus tier 3', () => {
  assert.equal(placeTier(byName('The Quad'), baseCtx), 1);
  assert.equal(placeTier(byName('Morrill Hall'), baseCtx), 1, 'key UNR landmark');
  assert.equal(placeTier(byName('John Tulloch Business Building'), baseCtx), 1, 'department building south of the campus polygon');
  assert.ok(!pointInPoly(world.meta.campus, byName('John Tulloch Business Building').x, byName('John Tulloch Business Building').z), 'it really sits outside meta.campus');
  assert.equal(isClassPlace(byName('John Tulloch Business Building'), baseCtx), true);
  assert.equal(placeTier({ name: 'Wolf Pack Claw', kind: 'poi', x: 135.2, z: 542.4, quadFunId: 'claw' }, baseCtx), 1, 'Quad attraction');
  assert.equal(placeTier({ name: 'Prof. Ada', kind: 'poi', x: 100, z: 100, profId: 'prof-eng' }, baseCtx), 1, 'professor errand');
  assert.equal(placeTier(byName('7-Eleven'), baseCtx), 3, 'off-campus POI');
  assert.equal(placeTier(byName('Circus Circus Reno'), baseCtx), 3);
  assert.equal(isCampusPlace(byName('7-Eleven'), baseCtx), false);
  assert.equal(isCampusPlace(byName('The Quad'), baseCtx), true);
  // a generic place inside the campus polygon that is no landmark/department is tier 2
  const inner = places.find((p) => pointInPoly(world.meta.campus, p.x, p.z) && placeTier(p, baseCtx) === 2);
  assert.ok(inner, 'there is at least one plain on-campus place');
  assert.equal(placeTier(inner, baseCtx), 2);
});

test('the active quest place is pinned at tier 0 and first in the campus-first ordering', () => {
  const morrill = byName('Morrill Hall');
  const ctx = { ...baseCtx, activeQuestPlace: { name: morrill.name, x: morrill.x, z: morrill.z } };
  assert.equal(placeTier(morrill, ctx), 0, 'matched by name');
  const near = places.find((p) => p !== morrill && Math.hypot(p.x - morrill.x, p.z - morrill.z) < 12);
  if (near) assert.equal(placeTier(near, ctx), 0, 'matched by proximity < 12 m');
  const ordered = orderMapPlaces(places, ctx);
  assert.equal(ordered[0].name, 'Morrill Hall', 'quest target first');
  const tiers = ordered.map((p) => placeTier(p, ctx));
  for (let i = 1; i < tiers.length; i++) assert.ok(tiers[i] >= tiers[i - 1], 'tiers non-decreasing');
  for (let i = 1; i < ordered.length; i++) {
    if (tiers[i] === tiers[i - 1]) {
      assert.ok(ordered[i - 1].name.localeCompare(ordered[i].name) <= 0, 'alphabetical within a tier');
    }
  }
  // every campus place comes before every off-campus POI
  const firstOff = tiers.indexOf(3);
  assert.ok(firstOff === -1 || tiers.slice(0, firstOff).every((t) => t <= 2), 'campus before off-campus');
});

test('partitionSearchRows with an empty query: campus first, off-campus collapsed with a count', () => {
  const entries = prepSearch(places);
  const collapsed = partitionSearchRows(entries, '', 80, baseCtx, false);
  assert.equal(collapsed.grouped, true);
  assert.ok(collapsed.offCount > 0, 'there are off-campus POIs (7-Eleven, Walgreens, Circus Circus…)');
  assert.equal(collapsed.rows.length, collapsed.campusCount, 'collapsed: only campus rows');
  assert.ok(collapsed.rows.every((r) => isCampusPlace(r.place, baseCtx)));
  const expanded = partitionSearchRows(entries, '', 80, baseCtx, true);
  assert.equal(expanded.rows.length, collapsed.campusCount + collapsed.offCount, 'expanded: campus + off-campus');
  assert.ok(expanded.rows.slice(collapsed.campusCount).every((r) => !isCampusPlace(r.place, baseCtx)), 'off-campus rows after the campus block');
  // with a quest target, the empty-query list pins it first
  const morrill = byName('Morrill Hall');
  const qctx = { ...baseCtx, activeQuestPlace: { name: 'Morrill Hall', x: morrill.x, z: morrill.z } };
  const q = partitionSearchRows(entries, '', 80, qctx, false);
  assert.equal(q.rows[0].place.name, 'Morrill Hall');
});

test('partitionSearchRows with a query searches ALL places, campus preferred on equal score', () => {
  const entries = prepSearch(places);
  const { rows } = partitionSearchRows(entries, 'hall', 80, baseCtx, false);
  assert.ok(rows.length > 0);
  assert.ok(rows.some((r) => isCampusPlace(r.place, baseCtx)), 'campus matches present');
  assert.ok(rows.some((r) => !isCampusPlace(r.place, baseCtx)) || rows.length < 80, 'off-campus matches are not excluded');
  for (let i = 1; i < rows.length; i++) {
    assert.ok(rows[i].score >= rows[i - 1].score, 'sorted by score');
    if (rows[i].score === rows[i - 1].score) {
      assert.ok(isCampusPlace(rows[i - 1].place, baseCtx) || !isCampusPlace(rows[i].place, baseCtx), 'campus first on equal score');
    }
  }
  // the plain scorer still exposes scores and keeps the HUD contract
  const scored = runSearchRowsScored(entries, 'quad', 8);
  assert.ok(scored.every((r) => Number.isFinite(r.score)));
  assert.ok(scored.some((r) => r.place.name === 'The Quad'));
});

test('defaultMapScale: phones get a tighter campus-focused zoom, desktop stays balanced', () => {
  const phone = defaultMapScale(390, 844, true);
  assert.ok(Math.abs(phone - 390 / 360) < 1e-9, `390x844 phone: min/360 = ${phone}`);
  assert.ok(phone > 0.95, 'well above the old 390/700 = 0.557');
  assert.equal(defaultMapScale(390, 844, false), phone, 'narrow screens count as phone even without isMobile');
  const desktop = defaultMapScale(1440, 900, false);
  assert.ok(Math.abs(desktop - 900 / 700) < 1e-9, `desktop keeps min/700 = ${desktop}`);
  assert.equal(defaultMapScale(1440, 900, true), 1.35, 'isMobile clamps to the cap');
  assert.equal(defaultMapScale(320, 568, true), 0.95, 'very small phones clamp to the floor');
});
