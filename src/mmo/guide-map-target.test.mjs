// Wave 3 GUIDE lane PR 2 tests: obstacle-free walkable routing (never through buildings or Manzanita Lake),
// one target everywhere (big map, minimap + off-map edge arrow, 3D world marker + distance), custom map pin
// arbitration & arrival auto-clear, YEAR setPin seam, and PR #293 polish (one next step, no stacked splash, concise names).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GUIDE } from './guide/switch.js';
import { buildWalkGraph, findWalkRoute, segmentHitsObstacle, pointInObstacle } from './guide/path.js';
import { normalizePinTarget, findBuildingAt, pinReached, pinMatchesSelection } from './guide/pin.js';
import { shortPlaceName, formatCompletion, applyAugustTick, NEVADAFIT_QUEST } from './guide/nevadafit.js';
import { createWorldMarker } from './guide/marker.js';
import { ERRANDS } from './quests.js';
import { drawMinimapQuest, drawFullMapQuest } from '../ui/mapdraw.js';

const world = JSON.parse(readFileSync(new URL('../../public/data/world.json', import.meta.url), 'utf8'));
const spawn = world.places.find((p) => p.name === 'The Quad');
const kc = world.places.find((p) => p.name === 'Mathewson-IGT Knowledge Center');
const eng = world.places.find((p) => p.name === 'William Pennington Engineering Building');
const statue = world.places.find((p) => p.name === 'John Mackay');
const lake = world.areas.find((a) => a.name === 'Manzanita Lake');

function makeFakeCtx() {
  const calls = [];
  const props = [];
  const ctx = new Proxy({}, {
    get(_, prop) {
      if (prop === 'measureText') return (t) => ({ width: String(t).length * 7 });
      return (...args) => calls.push([prop, args]);
    },
    set(_, prop, val) {
      props.push([prop, val]);
      return true;
    },
  });
  return { ctx, calls, props };
}

test('strict walkable graph routes around every building and Manzanita Lake with zero obstacle crossings', () => {
  const graph = buildWalkGraph(world, { avoidObstacles: true });
  assert.ok(graph.obstacles);
  assert.ok(graph.obstacles.buildings.length > 3000);
  assert.ok(graph.obstacles.water.length >= 4);

  // 1. All 10 errands + key landmarks + cross-lake routes
  const pairs = [];
  let prev = spawn;
  for (const q of ERRANDS) {
    const pl = world.places.find((p) => p.name === q.place);
    pairs.push([`errand:${q.id}`, prev, pl]);
    prev = pl;
  }
  pairs.push(
    ['Quad -> John Mackay', spawn, statue],
    ['Quad -> Knowledge Center', spawn, kc],
    ['Quad -> Pennington Engineering', spawn, eng],
    ['West shore -> East shore across Manzanita Lake', { x: -55, z: 585 }, { x: 65, z: 585 }],
    ['North of lake -> South of lake', { x: 0, z: 500 }, { x: 0, z: 675 }],
    ['Quad -> Center of Manzanita Lake (stops dry outside water)', spawn, { x: 0, z: 585 }],
  );

  for (const [label, a, b] of pairs) {
    const r = findWalkRoute(graph, a, b, { strictWalkable: true });
    assert.equal(r.mode, 'walk', `${label} should find a walkable route`);
    assert.ok(r.pts.length >= 2, `${label} should have waypoints`);
    for (let i = 1; i < r.pts.length; i++) {
      const p0 = r.pts[i - 1], p1 = r.pts[i];
      assert.equal(
        segmentHitsObstacle(graph.obstacles, p0[0], p0[1], p1[0], p1[1], { ignoreWater: true }),
        false,
        `${label} segment ${i} must never cross a building`,
      );
      assert.equal(
        segmentHitsObstacle(graph.obstacles, p0[0], p0[1], p1[0], p1[1], { ignoreBuildings: true }),
        false,
        `${label} segment ${i} must never cross Manzanita Lake or water`,
      );
    }
  }

  // Cross-lake route must detour around Manzanita Lake (significantly longer than 120 m straight line across water)
  const crossLake = findWalkRoute(graph, { x: -55, z: 585 }, { x: 65, z: 585 }, { strictWalkable: true });
  assert.ok(crossLake.length > 220, `cross-lake route must detour around water (got ${crossLake.length.toFixed(0)} m)`);

  // 2. Campus-wide audit across all named places: ZERO building crossings, ZERO straight-line fallbacks
  for (const pl of world.places) {
    const r = findWalkRoute(graph, spawn, pl, { strictWalkable: true });
    assert.ok(r.mode === 'walk' || r.mode === 'none', `${pl.name} must never return straight fallback`);
    for (let i = 1; i < r.pts.length; i++) {
      assert.equal(
        segmentHitsObstacle(graph.obstacles, r.pts[i - 1][0], r.pts[i - 1][1], r.pts[i][0], r.pts[i][1], { ignoreWater: true }),
        false,
        `${pl.name} segment ${i} crossed a building`,
      );
    }
  }

  // 3. Unreachable / off-map / missing graph returns mode: 'none' with empty pts (direction + distance only)
  const offMap = findWalkRoute(graph, { x: -5000, z: -5000 }, { x: 5000, z: 5000 }, { strictWalkable: true });
  assert.equal(offMap.mode, 'none');
  assert.deepEqual(offMap.pts, []);
  const noGraph = findWalkRoute(null, spawn, kc, { strictWalkable: true });
  assert.equal(noGraph.mode, 'none');
  assert.deepEqual(noGraph.pts, []);

  // 4. Manzanita Lake point check recognizes water cleanly
  assert.equal(pointInObstacle(graph.obstacles, 0, 585)?.name, lake.name);
});

test('custom map pin normalization, building polygon hit-test, and arrival auto-clear work for places, spots, and YEAR seam', () => {
  // YEAR department declaration seam: api.guide.setPin({ name, x, z, ref, label, action })
  const yrPin = normalizePinTarget({
    name: 'William Pennington Engineering Building',
    x: eng.x,
    z: eng.z,
    ref: eng.ref,
    label: 'William Pennington Engineering Building',
    action: 'Go to Pennington Engineering to declare Computer Science',
  }, world);
  assert.ok(yrPin);
  assert.equal(yrPin.isPin, true);
  assert.equal(yrPin.source, 'pin');
  assert.equal(yrPin.label, 'Pennington Engineering');
  assert.equal(yrPin.action, 'Go to Pennington Engineering to declare Computer Science');
  assert.equal(yrPin.ref, eng.ref);
  assert.ok(Number.isFinite(yrPin.top));

  // Building polygon hit-testing finds Knowledge Center when clicking inside its footprint
  const hitB = findBuildingAt(world, kc.x, kc.z);
  assert.ok(hitB);
  assert.equal(hitB.id, kc.ref);

  // Open ground marked spot
  const spotPin = normalizePinTarget({ name: 'Marked spot', x: spawn.x + 40, z: spawn.z + 20 }, world);
  assert.equal(spotPin.label, 'Marked spot');
  assert.equal(spotPin.action, 'Go to marked spot');
  assert.equal(pinMatchesSelection(spotPin, { x: spawn.x + 41, z: spawn.z + 21 }), true);
  assert.equal(pinMatchesSelection(yrPin, { x: 0, z: 0, ref: eng.ref }), true);

  // Arrival auto-clear: works within 12 m outside building wall on foot / low broom, rejects high overflight
  const kcBuilding = world.buildings.find((b) => b.id === kc.ref);
  const kcPin = normalizePinTarget({ name: kc.name, x: kc.x, z: kc.z, ref: kc.ref }, world);
  assert.equal(kcPin.label, 'Knowledge Center');
  assert.equal(pinReached(kcPin, { x: spawn.x, y: 0, z: spawn.z, mode: 'walk' }, { building: kcBuilding }), false);
  assert.equal(pinReached(kcPin, { x: kc.x, y: 0, z: kc.z, mode: 'walk' }, { building: kcBuilding }), true);
  assert.equal(pinReached(kcPin, { x: kc.x, y: 108, z: kc.z, mode: 'broom' }, { building: kcBuilding, groundY: 100 }), true);
  assert.equal(pinReached(kcPin, { x: kc.x, y: 135, z: kc.z, mode: 'broom' }, { building: kcBuilding, groundY: 100 }), false);
});

test('one target everywhere: custom pin draws sky-cyan on big map, minimap (inside + off-map edge arrow), and 3D world marker', () => {
  const kcPin = normalizePinTarget({ name: kc.name, x: kc.x, z: kc.z, ref: kc.ref }, world);

  // 1. Minimap: inside rim (sky-cyan diamond) AND outside rim (sky-cyan directional edge arrow)
  const mmNear = makeFakeCtx();
  drawMinimapQuest(mmNear.ctx, kcPin, { S: 148, p: { x: kc.x - 40, z: kc.z }, radius: 220, theta: 0 });
  assert.ok(mmNear.props.some(([k, v]) => k === 'fillStyle' && v === '#38c6ff'), 'near minimap pin uses sky-cyan');

  const mmFar = makeFakeCtx();
  drawMinimapQuest(mmFar.ctx, kcPin, { S: 148, p: { x: kc.x - 650, z: kc.z }, radius: 220, theta: 0 });
  assert.ok(mmFar.props.some(([k, v]) => k === 'fillStyle' && v === '#38c6ff'), 'off-map minimap edge arrow uses sky-cyan');
  assert.ok(mmFar.calls.some(([k]) => k === 'rotate'), 'off-map edge arrow rotates toward target');

  // 2. Full map: route + pin when mode='walk'; ZERO route line when mode='none'
  const fmWalk = makeFakeCtx();
  drawFullMapQuest(fmWalk.ctx, { ...kcPin, route: { mode: 'walk', pts: [[spawn.x, spawn.z], [kc.x, kc.z]] } }, {
    toScreen: (x, z) => [x, z], W: 1440, H: 900, s: 1, player: spawn, small: false,
  });
  assert.ok(fmWalk.calls.some(([k, a]) => k === 'setLineDash' && a[0]?.length > 0), 'walk route draws dashed path');
  assert.ok(fmWalk.calls.some(([k, a]) => k === 'fillText' && a[0] === 'Knowledge Center'));

  const fmNone = makeFakeCtx();
  drawFullMapQuest(fmNone.ctx, { ...kcPin, route: { mode: 'none', pts: [] } }, {
    toScreen: (x, z) => [x, z], W: 1440, H: 900, s: 1, player: spawn, small: false,
  });
  assert.equal(fmNone.calls.some(([k, a]) => k === 'setLineDash' && a[0]?.length > 0), false, 'mode=none draws zero route line');
  assert.ok(fmNone.calls.some(([k, a]) => k === 'fillText' && a[0] === 'Knowledge Center'), 'mode=none still draws destination pin + distance');

  // 3. 3D world marker switches smoothly between the magenta quest beacon and the sky-cyan map pin (4 draw calls)
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1440 / 900, 0.3, 30000);
  camera.position.set(spawn.x, 4, spawn.z);
  camera.lookAt(kc.x, 4, kc.z);
  camera.updateMatrixWorld();
  const engine = {
    scene, camera, playing: true,
    player: { x: spawn.x, z: spawn.z, heading: 0, mode: 'walk' },
    ctx: { THREE, world, heightAt: () => 0, nightFactor: () => 0 },
  };
  const marker = createWorldMarker(engine, null, { unifiedYear: true });
  marker.update(0.016, kcPin);
  assert.equal(marker.stats().visible, true);
  assert.equal(marker.stats().drawCalls, 4);
  const group = scene.getObjectByName('mmo:quest-marker');
  assert.equal(group.children[0].material.color.getHex(), 0x24b8ff, 'custom map pin renders sky-cyan 3D beacon');
  marker.update(0.016, { kind: 'point', id: 'nevadafit', label: 'John Mackay statue', x: statue.x, z: statue.z, fromYear: false });
  assert.equal(group.children[0].material.color.getHex(), 0xf0258c, 'clearing custom pin restores the magenta quest beacon (the quest star\'s colour)');
  marker.dispose();
});

test('PR #293 polish: one concise next step, non-truncating place names, no stacked splash, and clean CSS selectors', () => {
  // 1. Short place names (including all August college buildings) never exceed 28 chars
  for (const longName of [
    'William N Pennington Student Achievement Center',
    'Pennington Student Achievement Center',
    'William Pennington Engineering Building',
    'William N. Pennington Health Sciences Building',
    'William N. Pennington Heath Sciences Education',
    'Max C. Fleischmann Agriculture Building',
    'Davidson Mathematics and Science Center',
    'Davidson Math and Science Center',
    'Mathewson-IGT Knowledge Center',
    'Joe Crowley Student Union',
    'E. L. Wiegand Fitness Center',
    'Rancho San Rafael Regional Park',
  ]) {
    const short = shortPlaceName(longName);
    assert.ok(short.length <= 28, `shortPlaceName("${longName}") = "${short}" (${short.length} chars)`);
  }

  // 2. formatCompletion outputs strictly ONE next step and folds Level Up into the badge pill
  const ann = formatCompletion(
    NEVADAFIT_QUEST,
    { id: 'year-august', title: 'August: Move-in', action: 'Go to Pennington Student Center' },
    { paid: true, xp: 60, leveledTo: 2 },
  );
  assert.equal(ann.xpText, '+60 XP · Level 2');
  assert.equal(ann.nextLine, 'Next: Go to Pennington Student Center');
  assert.doesNotMatch(ann.nextLine, /August: Move-in/, 'must never repeat August: Move-in in next step');

  // 3. August ticks 1, 2, 3 all scheduleNext so completion banner clears cleanly before next step takes over
  for (const ticks of [1, 2, 3]) {
    const qstate = { seen: [], accepted: [], done: ticks > 1 ? ['nevadafit'] : [] };
    const r = applyAugustTick({ hall: 'argenta', college: 'unsure', ticks }, qstate, {
      payQuest: () => true,
      getLevel: () => (ticks === 1 ? 2 : 1),
      nextQuest: () => ({ id: 'year-august', title: 'August: Move-in', action: 'Go to Pennington Student Center' }),
    });
    assert.equal(r.scheduleNext, true, `August tick ${ticks} must wait to show next step until completion banner clears`);
  }

  // 4. CSS suppresses stacked splashes and uses descendant .mmo-in-duel selectors
  const questCss = readFileSync(new URL('./guide/guide-quest.css', import.meta.url), 'utf8');
  assert.match(questCss, /:has\(\.mmo-qdone:not\(\[hidden\]\)\) \.mmo-banner/);
  assert.match(questCss, /:has\(\.mmo-qdone:not\(\[hidden\]\)\) \.xp-pop/);
  assert.match(questCss, /:has\(\.mmo-qdone:not\(\[hidden\]\)\) \.toast/);
  const pinCss = readFileSync(new URL('./guide/guide-pin.css', import.meta.url), 'utf8');
  assert.match(pinCss, /\.mmo-on \.mmo-in-duel \.mmo-pin-card/);
  assert.doesNotMatch(pinCss, /\.mmo-on\.mmo-in-duel/);
  assert.match(pinCss, /\.compact \.mmo-on \.mmo-pin-card-title[\s\S]*?-webkit-line-clamp:\s*2/);

  // 5. marker.js has one beam ramp tinted by the material; guide/index.js keeps mmo-guide-year when pinning over Sept/Oct; search.js ArrowUp wraps cleanly
  const markerSrc = readFileSync(new URL('./guide/marker.js', import.meta.url), 'utf8');
  assert.match(markerSrc, /function beamTexture\(\)[\s\S]*?rgba\(255,255,255,0\.82\)/, 'one white beam ramp: the material colour tints it (quest magenta, pin cyan)');
  assert.doesNotMatch(markerSrc, /245,190,62|0xebb226|0xf5c654/, 'no gold left in the beacon: the quest beacon is the quest star\'s magenta');
  assert.doesNotMatch(markerSrc, /function pinBeamTexture\(/, 'quest and pin share the one white ramp (no second texture)');
  const guideIdxSrc = readFileSync(new URL('./guide/index.js', import.meta.url), 'utf8');
  assert.match(guideIdxSrc, /mmo-guide-year',\s*!!\(cur\?\.fromYear \|\| questTarget\?\.fromYear\)/);
  const searchSrc = readFileSync(new URL('../ui/search.js', import.meta.url), 'utf8');
  assert.match(searchSrc, /active <= 0 \? results\.length - 1 : active - 1/);

  // 6. Switch defaults to off
  assert.equal(GUIDE, false);
});
