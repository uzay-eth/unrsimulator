// Every live quest has a marker (#52). The issue was written for the daily tasks of PR #11, which are not live; the
// quest line that is live is QUEST_LINE of src/mmo/quests.js. With the real world data, each of its quests must resolve
// to a guide target inside the map (an errand: a point at its place, with the roof height where the place has a
// building; a collecting quest: a wide area, never a single spot), and both map layers must draw it without throwing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { QUEST_LINE, ERRANDS, COLLECT_QUESTS } from './quests.js';
import { resolvePlaceTarget } from './guide/target.js';
import { drawMinimapQuest, drawFullMapQuest } from '../ui/mapdraw.js';

const world = JSON.parse(readFileSync(new URL('../../public/data/world.json', import.meta.url), 'utf8'));
const B = world.meta.bounds;
const inMap = (x, z) => x >= B.minX && x <= B.maxX && z >= B.minZ && z <= B.maxZ;
const placeOf = (name) => world.places.find((p) => p.name === name || p.aka?.includes(name)) || null;

function recorder() {
  const calls = [];
  const g = new Proxy({}, {
    get(_, prop) {
      if (prop === 'measureText') return (t) => ({ width: String(t).length * 7 });
      return (...args) => { calls.push([prop, args]); };
    },
    set() { return true; },
  });
  return { g, calls };
}

test('the live quest line is the errands and the collecting quests, nothing else', () => {
  assert.equal(QUEST_LINE.length, ERRANDS.length + COLLECT_QUESTS.length);
  assert.ok(QUEST_LINE.length >= 13);
});

for (const q of QUEST_LINE) {
  test(`quest ${q.id} (${q.kind}) resolves to a marker inside the map and both maps draw it`, () => {
    const tgt = resolvePlaceTarget(q, { places: world.places }, world);
    assert.ok(tgt, `${q.id}: no target`);
    assert.equal(tgt.id, q.id);
    assert.ok(Number.isFinite(tgt.x) && Number.isFinite(tgt.z), `${q.id}: target not finite`);
    assert.ok(inMap(tgt.x, tgt.z), `${q.id}: target ${tgt.x},${tgt.z} outside the map bounds`);
    assert.ok(tgt.label, `${q.id}: no label`);

    if (q.kind === 'errand') {
      const p = placeOf(q.place);
      assert.ok(p, `${q.id}: place ${q.place} not in world.places`);
      assert.equal(tgt.kind, 'point');
      assert.equal(tgt.top ?? null, null, `${q.id}: marker sits on the ground, not the roof`);
      const b = p.ref ? world.buildings.find((x) => x.id === p.ref) : null;
      if (b && Array.isArray(b.fp) && b.fp.length >= 3) {
        assert.ok(Math.hypot(tgt.x - p.x, tgt.z - p.z) < 80, `${q.id}: entrance drifted away from ${q.place}`);
      } else {
        assert.equal(tgt.x, p.x);
        assert.equal(tgt.z, p.z);
      }
    } else {
      assert.equal(q.kind, 'collect');
      assert.equal(tgt.kind, 'area');
      assert.ok(tgt.radius >= 100, `${q.id}: area radius ${tgt.radius} < 100 m`);
    }

    // minimap: next to it (pin or area circle) and far from it (edge arrow)
    for (const off of [30, 900]) {
      const { g, calls } = recorder();
      assert.doesNotThrow(() => drawMinimapQuest(g, tgt, { S: 148, p: { x: tgt.x - off, z: tgt.z }, radius: 220, theta: 0.7 }));
      assert.ok(calls.length > 4, `${q.id}: minimap drew nothing at ${off} m`);
    }
    // full map: the quest star with a route for a point, a dashed circle (never a single spot) for an area
    const { g, calls } = recorder();
    const player = { x: tgt.x - 120, z: tgt.z + 80 };
    const withRoute = tgt.kind === 'point' ? { ...tgt, route: { mode: 'straight', pts: [[player.x, player.z], [tgt.x, tgt.z]] } } : tgt;
    assert.doesNotThrow(() => drawFullMapQuest(g, withRoute, { toScreen: (x, z) => [x * 0.5 + 720, z * 0.5 + 450], W: 1440, H: 900, s: 0.5, player, small: false }));
    assert.ok(calls.some(([k, a]) => k === 'fillText' && a[0] === tgt.label), `${q.id}: full map label missing`);
    const pin = calls.some(([k]) => k === 'bezierCurveTo');
    const star = calls.filter(([k]) => k === 'lineTo').length >= 9; // ten corners; a straight route alone is one lineTo
    const dashed = calls.some(([k, a]) => k === 'setLineDash' && a[0]?.length > 0);
    if (tgt.kind === 'point') assert.ok(star && !pin, `${q.id}: a quest point is the star on the full map (the teardrop is a player's own pin)`);
    else { assert.ok(dashed && !pin && !star, `${q.id}: an area must be a dashed circle, never a single spot`); }
  });
}
