// Lane Q PR 1 tests: fixed linear quest order, one-scroll rule, no level gate, no future quest text leak,
// legacy save carry-over, First Year chapter running override, arrival (including broom altitude & building footprints),
// footpath A* routing with straight-line fallback, map marker drawing, and world-pin safe-rect avoidance.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ERRANDS, COLLECT_QUESTS, QUEST_LINE, MAX_SCROLLS, buildQuestLine, currentQuest, carryOverState,
  scrollsFor, newScrolls, questProgress, errandReached, loadState, saveState,
  isQuestUnavailable, collectProgress, collectInfoForKind, applyCollectPickup,
} from './quests.js';
import { questLetter } from './ui.js';
import { buildWalkGraph, findWalkRoute } from './guide/path.js';
import { readYearChapters, activeRunningYearChapter, resolveYearTarget, YEAR_KEYS } from './guide/year.js';
import { resolvePlaceTarget } from './guide/target.js';
import { overlapsAny } from './guide/marker.js';
import { drawMinimapQuest, drawFullMapQuest } from '../ui/mapdraw.js';
import {
  KINDS, SETS, UNLOCKS, EVERYTHING_UNLOCK, PICKUP_XP,
  pickupXpFor, kindReason, setReason, everythingReason, pickupMessage, huntAvailability,
} from '../ui/huntutil.js';
import { createHunt } from '../hunt/index.js';
import { createLink } from '../net/link.js';
import { buildSpots } from '../../server/hunt/spots.js';
import { huntServer, player as huntPlayer, signIn as huntSignIn, walkTo as huntWalkTo, spots as huntSpots } from '../../server/hunt/testkit.js';

const world = JSON.parse(readFileSync(new URL('../../public/data/world.json', import.meta.url), 'utf8'));
const byId = new Map(world.buildings.map((b) => [b.id, b]));
const spawn = world.places.find((p) => p.name === 'The Quad');

function memStore(init = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}

test('quest line starts right next to The Quad spawn and moves outward in fixed order', () => {
  const expectedOrder = [
    'first-building', 'keck', 'advising', 'first-meal', 'library',
    'the-joe', 'workout', 'lawlor', 'planetarium', 'stadium',
  ];
  assert.deepEqual(ERRANDS.map((q) => q.id), expectedOrder);
  // First quest (Morrill Hall) is close to spawn (< 120 m) but never auto-completed at spawn
  const q1Place = world.places.find((p) => p.name === ERRANDS[0].place);
  const d1 = Math.hypot(q1Place.x - spawn.x, q1Place.z - spawn.z);
  assert.ok(d1 > ERRANDS[0].r && d1 < 120, `first quest distance ${d1.toFixed(1)} m`);
  // First three quests are each short walks (< 250 m per hop)
  let prev = spawn;
  for (let i = 0; i < 3; i++) {
    const pl = world.places.find((p) => p.name === ERRANDS[i].place);
    const hop = Math.hypot(pl.x - prev.x, pl.z - prev.z);
    assert.ok(hop < 250, `hop ${i + 1} (${ERRANDS[i].id}) is ${hop.toFixed(1)} m`);
    prev = pl;
  }
  // Last quest is far north at Mackay Stadium (> 800 m from spawn)
  const lastPlace = world.places.find((p) => p.name === ERRANDS.at(-1).place);
  assert.ok(Math.hypot(lastPlace.x - spawn.x, lastPlace.z - spawn.z) > 800);
});

test('one-scroll rule: at most 1 scroll at every point along the line, level never gates or unlocks extras', () => {
  assert.equal(MAX_SCROLLS, 1);
  const state = { seen: [], accepted: [], done: [] };
  for (let i = 0; i < ERRANDS.length; i++) {
    const sLow = scrollsFor(1, state, ERRANDS);
    const sHigh = scrollsFor(99, state, ERRANDS);
    assert.equal(sLow.length, 1);
    assert.deepEqual(sLow.map((q) => q.id), [ERRANDS[i].id]);
    assert.deepEqual(sHigh.map((q) => q.id), [ERRANDS[i].id]);
    assert.deepEqual(newScrolls(1, state, ERRANDS).map((q) => q.id), [ERRANDS[i].id]);
    state.seen.push(ERRANDS[i].id);
    assert.deepEqual(newScrolls(50, state, ERRANDS), []);
    state.done.push(ERRANDS[i].id);
  }
  assert.deepEqual(scrollsFor(1, state, ERRANDS), []);
  assert.deepEqual(newScrolls(99, state, ERRANDS), []);
});

test('Quests window progress model shows current, finished, and "X of N", never texts of quests to come', () => {
  const api = { mountYearDoors() {}, deferYearBanner: () => false, activateYearControl() {}, places: [{ name: 'Trail to the N' }] };
  const line = buildQuestLine({ errands: ERRANDS, collectQuests: COLLECT_QUESTS, yearChapters: readYearChapters({ api, world, storage: memStore() }) });
  assert.equal(line.length, 16);

  const st = { seen: ['first-building', 'keck', 'advising'], accepted: ['advising'], done: ['first-building', 'keck'] };
  const prog = questProgress(st, line);
  assert.equal(prog.label, '3 of 16');
  assert.equal(prog.doneCount, 2);
  assert.equal(prog.total, 16);
  assert.equal(prog.current.id, 'advising');
  assert.deepEqual(prog.finished.map((q) => q.id), ['first-building', 'keck']);

  // Ensure zero upcoming quest ids or titles leak in the returned model
  const serialized = JSON.stringify(prog);
  for (const future of line.slice(3)) {
    assert.equal(serialized.includes(future.title), false, `leaked future title: ${future.title}`);
    assert.equal(serialized.includes(future.ask), false, `leaked future ask: ${future.id}`);
  }

  // All finished
  const allDone = { seen: line.map((q) => q.id), accepted: [], done: line.map((q) => q.id) };
  const endProg = questProgress(allDone, line);
  assert.equal(endProg.current, null);
  assert.equal(endProg.label, '16 of 16');
  assert.equal(endProg.doneCount, 16);
});

test('legacy save carry-over keeps every done quest and picks earliest unfinished as the sole current quest', () => {
  // Old player had accepted advising & library, finished first-meal (#4) & keck (#2), never finished first-building (#1)
  const old = {
    seen: ['advising', 'first-meal', 'first-building', 'library'],
    accepted: ['advising', 'library', 'the-joe'],
    done: ['first-meal', 'keck'],
  };
  const next = carryOverState(old, ERRANDS);
  assert.deepEqual(next.done, ['first-meal', 'keck']);
  assert.deepEqual(next.accepted, ['first-building']);
  assert.equal(currentQuest(next, ERRANDS).id, 'first-building');

  // Finishing #1 skips #2 (already done) and lands on #3 (advising)
  next.done.push('first-building');
  assert.equal(currentQuest(next, ERRANDS).id, 'advising');
  // Finishing #3 skips #4 (already done) and lands on #5 (library)
  next.done.push('advising');
  assert.equal(currentQuest(next, ERRANDS).id, 'library');
});

test('while a First Year chapter is running, it is the single current quest and resolves its live tick target', () => {
  const storage = memStore({
    [YEAR_KEYS.august]: JSON.stringify({ hall: 'argenta', college: 'engineering', ticks: 1, doneDate: null }),
  });
  const api = { mountYearDoors() {}, deferYearBanner: () => true, activateYearControl() {}, places: world.places };
  const chapters = readYearChapters({ api, world, storage });
  const line = buildQuestLine({ errands: ERRANDS, yearChapters: chapters });
  const running = activeRunningYearChapter({ api, world, storage });

  assert.ok(running);
  assert.equal(running.id, 'year-august');
  assert.equal(running.target.label, 'William Pennington Engineering Building');

  const st = { seen: [], accepted: [], done: [] };
  const cur = currentQuest(st, line, { runningYear: running });
  assert.equal(cur.id, 'year-august');
  // Strictly 1 scroll on screen: the running chapter, not Morrill Hall alongside it
  assert.deepEqual(scrollsFor(1, st, line, { runningYear: running }).map((q) => q.id), ['year-august']);

  // Once August finishes (ticks = 4), activeRunningYearChapter returns null and line resumes at first-building
  storage.setItem(YEAR_KEYS.august, JSON.stringify({ hall: 'argenta', college: 'engineering', ticks: 4, doneDate: '2026-12-04' }));
  assert.equal(activeRunningYearChapter({ api, world, storage }), null);
  const afterChapters = readYearChapters({ api, world, storage });
  const afterLine = buildQuestLine({ errands: ERRANDS, yearChapters: afterChapters });
  assert.equal(currentQuest(st, afterLine, { runningYear: null }).id, 'first-building');
  assert.equal(afterLine.find((q) => q.id === 'year-august').done, true);

  // September & October targets also resolve cleanly
  const septTarget = resolveYearTarget('september', { hall: 'argenta', college: 'science', ticks: 2, doneDate: null }, world);
  assert.equal(septTarget.label, 'Rancho San Rafael Regional Park');
  const octTarget = resolveYearTarget('october', { hall: 'argenta', college: 'science', ticks: 1, doneDate: null }, world);
  assert.equal(octTarget.label, 'The N trailhead');
});

test('arrival works on foot at the building, never from a broom or horse, and every building errand is reachable outside its wall', () => {
  // Large buildings like Lawlor Events Center and Knowledge Center are reachable outside their footprints
  for (const q of ERRANDS) {
    const place = world.places.find((p) => p.name === q.place);
    const b = place?.ref ? byId.get(place.ref) : null;
    assert.ok(place, q.place);
    if (b?.fp?.length >= 3) {
      // Pick a point 4 m outside the closest vertex to place centre
      let bestV = b.fp[0], bd = Infinity;
      for (const v of b.fp) {
        const d = Math.hypot(v[0] - place.x, v[1] - place.z);
        if (d < bd) { bd = d; bestV = v; }
      }
      const dx = bestV[0] - place.x, dz = bestV[1] - place.z;
      const len = Math.hypot(dx, dz) || 1;
      const outside = { x: bestV[0] + (dx / len) * 4, z: bestV[1] + (dz / len) * 4, mode: 'walk' };
      assert.equal(errandReached(q, place, outside, { building: b }), true, `${q.id} must be reachable 4 m outside its wall`);
    }
  }

  const q0 = ERRANDS[0];
  const p0 = world.places.find((p) => p.name === q0.place);
  assert.equal(errandReached(q0, p0, { x: p0.x, y: 103, z: p0.z, mode: 'broom' }, { groundY: 100 }), false, 'a broom never completes an errand');
  assert.equal(errandReached(q0, p0, { x: p0.x, y: 100, z: p0.z, mode: 'horse' }), false, 'a horse never completes an errand');
  assert.equal(errandReached(q0, p0, { x: p0.x, z: p0.z, mode: 'walk' }, { spot: { x: p0.x, z: p0.z }, spotRadius: 6 }), true);
  assert.equal(errandReached(q0, p0, { x: p0.x + 20, z: p0.z, mode: 'walk' }, { spot: { x: p0.x, z: p0.z }, spotRadius: 6 }), false);
});

test('footpath A* router finds walking routes between all 10 errands and falls back to straight line off-graph', () => {
  const graph = buildWalkGraph(world);
  let prev = spawn;
  for (const q of ERRANDS) {
    const pl = world.places.find((p) => p.name === q.place);
    const route = findWalkRoute(graph, prev, pl);
    assert.equal(route.mode, 'walk', `${q.id} should route along campus walks`);
    assert.ok(route.pts.length >= 3, `${q.id} should have intermediate walk waypoints`);
    assert.ok(route.length >= Math.hypot(pl.x - prev.x, pl.z - prev.z) - 1);
    prev = pl;
  }
  // Straight-line fallback when graph is absent or endpoints are far off the footpath network
  const noGraph = findWalkRoute(null, spawn, { x: 200, z: 600 });
  assert.equal(noGraph.mode, 'straight');
  assert.equal(noGraph.pts.length, 2);
  const offMap = findWalkRoute(graph, { x: -5000, z: -5000 }, { x: 5000, z: 5000 });
  assert.equal(offMap.mode, 'straight');
  assert.equal(offMap.pts.length, 2);
});

test('map marker layers draw minimap pin / edge arrow and full-map pin + label + route without errors', () => {
  const calls = [];
  const fakeCtx = new Proxy({}, {
    get(_, prop) {
      if (prop === 'measureText') return (t) => ({ width: String(t).length * 7 });
      return (...args) => calls.push([prop, args]);
    },
    set() { return true; },
  });
  const tgt = resolvePlaceTarget(ERRANDS[0], { places: world.places }, world);
  assert.ok(tgt && tgt.kind === 'point' && tgt.top == null);

  // Minimap: inside rim (pin) and outside rim (edge arrow)
  drawMinimapQuest(fakeCtx, tgt, { S: 148, p: { x: tgt.x - 40, z: tgt.z }, radius: 220, theta: 0 });
  const nearCalls = calls.length;
  assert.ok(nearCalls > 5);
  drawMinimapQuest(fakeCtx, tgt, { S: 148, p: { x: tgt.x - 600, z: tgt.z }, radius: 220, theta: 0 });
  assert.ok(calls.length > nearCalls + 4);

  // Full map: route + pin + place name & distance
  const beforeFull = calls.length;
  drawFullMapQuest(fakeCtx, { ...tgt, route: { mode: 'walk', pts: [[spawn.x, spawn.z], [tgt.x, tgt.z]] } }, {
    toScreen: (x, z) => [x, z], W: 1440, H: 900, s: 1, player: spawn, small: false,
  });
  assert.ok(calls.some(([k, a], i) => i >= beforeFull && k === 'fillText' && a[0] === 'Morrill Hall'));
  assert.ok(calls.some(([k, a], i) => i >= beforeFull && k === 'fillText' && /\d+ m/.test(a[0])));

  // World pin safe-rect guard catches control overlap cleanly
  assert.equal(overlapsAny([10, 10, 80, 40], [[0, 0, 50, 50]]), true);
  assert.equal(overlapsAny([100, 100, 180, 130], [[0, 0, 50, 50]]), false);
});

// ---------- PR 2: collecting quests, area-never-spot map guide, pickup XP & messages, Bag reasons ----------

test('at least three collecting quests are spread through the fixed quest line and mark broad campus areas (never single spots)', () => {
  assert.ok(COLLECT_QUESTS.length >= 3);
  const ids = QUEST_LINE.map((q) => q.id);
  const positions = COLLECT_QUESTS.map((q) => ids.indexOf(q.id));
  assert.deepEqual(positions, [3, 7, 11], 'spread across early, mid and late parts of the line');

  // Verify Devon needs three pine cones is present with exact giver/kind/count
  const devon = COLLECT_QUESTS.find((q) => q.collectKind === 'cone');
  assert.ok(devon);
  assert.equal(devon.giver, 'Devon');
  assert.equal(devon.count, 3);
  assert.match(devon.title, /Devon needs three pine cones/i);

  // Verify against real hunt spots: every collecting quest area is wide (>= 100 m) and contains >= 10 spots of its kind
  const { spots } = buildSpots();
  for (const q of COLLECT_QUESTS) {
    assert.equal(q.kind, 'collect');
    assert.ok(q.giver && q.collectKind && q.count >= 1 && q.xp > 0);
    assert.equal(q.fact, undefined, `${q.id} must not invent university facts`);
    assert.ok(q.area && q.area.radius >= 100, `${q.id} area radius must be wide, never a single spot`);

    const tgt = resolvePlaceTarget(q, { places: world.places }, world);
    assert.equal(tgt.kind, 'area');
    assert.equal(tgt.radius, q.area.radius);

    const matchingSpots = spots.filter((s) => s.kind === q.collectKind && Math.hypot(s.x - q.area.x, s.z - q.area.z) <= q.area.radius);
    assert.ok(matchingSpots.length >= 10, `${q.id} area should contain plenty of ${q.collectKind} spots (got ${matchingSpots.length})`);

    // Area draws a dashed area circle (setLineDash), NEVER a teardrop pin (bezierCurveTo)
    const calls = [];
    const fakeCtx = new Proxy({}, {
      get(_, prop) {
        if (prop === 'measureText') return (t) => ({ width: String(t).length * 7 });
        return (...args) => calls.push([prop, args]);
      },
      set() { return true; },
    });
    drawFullMapQuest(fakeCtx, tgt, { toScreen: (x, z) => [x, z], W: 1440, H: 900, s: 0.6, player: spawn, small: false });
    assert.ok(calls.some(([k, a]) => k === 'setLineDash' && a[0]?.length > 0), `${q.id} draws dashed area ring`);
    assert.equal(calls.some(([k]) => k === 'bezierCurveTo'), false, `${q.id} must NEVER draw a single-spot pin`);
    drawMinimapQuest(fakeCtx, tgt, { S: 148, p: { x: q.area.x, z: q.area.z }, radius: 220, theta: 0 });
  }
});

test('collecting quest progress tracks pickups, honours pre-held bag items without off-by-one, and persists counts cleanly', () => {
  const doneBeforePebbles = ['first-building', 'keck', 'advising'];
  const st = { seen: [...doneBeforePebbles, 'collect-pebbles'], accepted: ['collect-pebbles'], done: [...doneBeforePebbles] };

  // Info reflects active quest
  const info0 = collectInfoForKind('pebble', st, QUEST_LINE, { bagItems: { pebble: 0 } });
  assert.equal(info0.active, true);
  assert.equal(info0.have, 0);
  assert.equal(info0.count, 3);
  assert.equal(info0.giver, 'Hector');

  // Unrelated later quest (Devon / cone) is NOT active yet, but still reports giver/count for the Bag
  const coneInfo = collectInfoForKind('cone', st, QUEST_LINE, { bagItems: { cone: 1 } });
  assert.equal(coneInfo.active, false);
  assert.equal(coneInfo.done, false);
  assert.equal(coneInfo.giver, 'Devon');
  assert.equal(coneInfo.have, 1);

  // Pick up 1 -> 2 -> 3 (even when bagItems is already updated to n=2 before applyCollectPickup runs)
  const p1 = applyCollectPickup(st, 'pebble', QUEST_LINE, { bagItems: { pebble: 1 }, bagCount: 1 });
  assert.equal(p1.matched, true);
  assert.equal(p1.have, 1);
  assert.equal(p1.completed, false);

  const p2 = applyCollectPickup(st, 'pebble', QUEST_LINE, { bagItems: { pebble: 2 }, bagCount: 2 });
  assert.equal(p2.have, 2, 'must not double-count when bag already shows n=2');
  assert.equal(p2.completed, false);

  // Persist & reload counts
  const store = memStore();
  saveState(st, store);
  const reloaded = loadState(store);
  assert.equal(reloaded.counts['collect-pebbles'], 2);
  assert.equal(carryOverState(reloaded, QUEST_LINE).counts['collect-pebbles'], 2);

  const p3 = applyCollectPickup(st, 'pebble', QUEST_LINE, { bagItems: { pebble: 3 }, bagCount: 3 });
  assert.equal(p3.have, 3);
  assert.equal(p3.completed, true);

  // Pre-held items already count when reaching a collecting quest later
  const coneQ = COLLECT_QUESTS.find((q) => q.id === 'collect-cones');
  assert.deepEqual(collectProgress(coneQ, { seen: [], accepted: [], done: [] }, { cone: 2 }), { have: 2, count: 3, done: false });
  assert.deepEqual(collectProgress(coneQ, { seen: [], accepted: [], done: [] }, { cone: 5 }), { have: 3, count: 3, done: false });
});

test('server-validated pickups grant small XP in createHunt; refused pickErr grants no XP', () => {
  const handlers = new Map();
  const net = {
    on(ev, cb) {
      if (!handlers.has(ev)) handlers.set(ev, new Set());
      handlers.get(ev).add(cb);
      return () => handlers.get(ev).delete(cb);
    },
    emit(ev, payload) { for (const cb of handlers.get(ev) || []) cb(payload); },
    hunt: { on: true, finds: new Map(), bag: null, season: null, requestBag() {} },
  };
  const grants = [];
  const ctx = {
    net,
    progress: { grant(amount, reason) { grants.push({ amount, reason }); } },
    getPlayer: () => ({ x: 0, y: 0, z: 0 }),
  };
  const hunt = createHunt(ctx, null);
  const gots = [];
  hunt.api.on('got', (m) => gots.push(m));

  // Common (+5), set piece (+10), rare (+15)
  net.emit('got', { k: 'a', kind: 'cone', n: 1, points: 1 });
  net.emit('got', { k: 'b', kind: 'set:lake', set: 'lake', piece: 'Smooth Skipping Stone', n: 1, points: 3 });
  net.emit('got', { k: 'c', kind: 'feather', n: 1, points: 5 });
  // Refused pick (gone / daily respawn already taken) grants zero XP
  net.emit('pickErr', { k: 'd', why: 'gone' });

  assert.deepEqual(grants, [
    { amount: PICKUP_XP.common, reason: 'hunt' },
    { amount: PICKUP_XP.set, reason: 'hunt' },
    { amount: PICKUP_XP.rare, reason: 'hunt' },
  ]);
  assert.deepEqual(gots.map((g) => g.xp), [5, 10, 15]);
  assert.deepEqual(gots.map((g) => g.seq), [1, 2, 3]);
  assert.equal(pickupXpFor('pebble'), 5);
  assert.equal(pickupXpFor('set:quad'), 10);
  assert.equal(pickupXpFor('compass'), 15);
  assert.equal(pickupXpFor('unknown'), 0);
  hunt.dispose();
});

test('pickup messages and Bag lines explain why every item and set matters and contain zero banned HUNT.md words', () => {
  // Forbidden words from docs/HUNT.md (never in hunt/bag/pickup UI)
  const BANNED = /\b(prize|money|dollars?|usd|wolfbucks|wolf\s*card|win|winner|reward|gift\s*card|raffle|contest)\b/i;
  const allTexts = [];

  // 1. Active collecting quest pickup message ("Pine Cone 2 of 3 for Devon" / "+5 XP")
  const mActive = pickupMessage({ kind: 'cone', name: 'Pine Cone', xp: 5 }, {
    quest: { active: true, done: false, giver: 'Devon', count: 3, have: 2, completed: false },
    held: 2,
  });
  assert.equal(mActive.title, 'Pine Cone 2 of 3 for Devon');
  assert.equal(mActive.sub, '+5 XP');
  allTexts.push(mActive.title, mActive.sub);

  // 2. Completing pickup message
  const mDone = pickupMessage({ kind: 'cone', name: 'Pine Cone', xp: 5 }, {
    quest: { active: true, done: true, giver: 'Devon', count: 3, have: 3, completed: true },
    held: 3,
  });
  assert.equal(mDone.title, 'Pine Cone 3 of 3 for Devon');
  assert.match(mDone.sub, /\+5 XP/);
  assert.match(mDone.sub, /Quest complete/);
  allTexts.push(mDone.title, mDone.sub);

  // 3. Set piece pickup message ("Lakeside set 3 of 5 · +10 XP")
  const mSet = pickupMessage({ kind: 'set:lake', set: 'lake', setName: 'Lakeside', piece: 'Smooth Skipping Stone', xp: 10 }, {
    setHave: 3, setTotal: 5, unlockName: UNLOCKS['saddle:0'].name,
  });
  assert.equal(mSet.title, 'Lakeside set 3 of 5 · +10 XP');
  assert.match(mSet.sub, /Smooth Skipping Stone/);
  assert.match(mSet.sub, new RegExp(UNLOCKS['saddle:0'].name));
  allTexts.push(mSet.title, mSet.sub);

  // 4. Rare pickup message
  const mRare = pickupMessage({ kind: 'feather', name: 'Silver Feather', xp: 15 }, { held: 1 });
  assert.match(mRare.title, /\+15 XP/);
  assert.match(mRare.sub, /Everything/);
  allTexts.push(mRare.title, mRare.sub);

  // 5. Common daily find (Autumn Leaf) & queued collecting quest item
  const mLeaf = pickupMessage({ kind: 'leaf', name: 'Autumn Leaf', xp: 5 }, { held: 2 });
  assert.match(mLeaf.title, /\+5 XP/);
  allTexts.push(mLeaf.title, mLeaf.sub);
  const mQueued = pickupMessage({ kind: 'pebble', name: 'Lake Pebble', xp: 5 }, {
    quest: { active: false, done: false, giver: 'Hector', count: 3, have: 1 }, held: 1,
  });
  assert.match(mQueued.sub, /Hector asks for 3/);
  allTexts.push(mQueued.title, mQueued.sub);

  // 6. Every single item kind in Bag gets a non-empty one-line reason naming XP + quest or Everything look
  for (const k of KINDS) {
    const q = COLLECT_QUESTS.find((c) => c.collectKind === k.id) || null;
    const states = q
      ? [
        { active: true, done: false, giver: q.giver, count: q.count, have: 1 },
        { active: false, done: false, giver: q.giver, count: q.count, have: 0 },
        { active: false, done: true, giver: q.giver, count: q.count, have: q.count },
      ]
      : [null];
    for (const qState of states) {
      const line = kindReason(k, { quest: qState });
      assert.ok(line.length > 0, `kindReason missing for ${k.id}`);
      assert.match(line, /\+\d+ XP/, `kindReason must mention XP for ${k.id}`);
      if (qState) assert.match(line, new RegExp(qState.giver), `kindReason must name quest giver for ${k.id}`);
      if (k.tier === 'rare') assert.match(line, /Everything/, `rare kindReason must mention Everything for ${k.id}`);
      allTexts.push(line);
    }
  }

  // 7. Every set & Everything in Bag clearly states what finishing it gives
  for (const s of SETS) {
    const unlockName = UNLOCKS[s.unlock].name;
    const lockedLine = setReason({ ...s, total: s.pieces.length }, { unlockName, open: false });
    const openLine = setReason({ ...s, total: s.pieces.length }, { unlockName, open: true });
    assert.match(lockedLine, new RegExp(unlockName));
    assert.match(lockedLine, /\+10 XP/);
    assert.match(openLine, new RegExp(unlockName));
    allTexts.push(lockedLine, openLine);
  }
  const evLocked = everythingReason({ unlockName: UNLOCKS[EVERYTHING_UNLOCK].name, open: false });
  const evOpen = everythingReason({ unlockName: UNLOCKS[EVERYTHING_UNLOCK].name, open: true });
  assert.match(evLocked, new RegExp(UNLOCKS[EVERYTHING_UNLOCK].name));
  assert.match(evOpen, new RegExp(UNLOCKS[EVERYTHING_UNLOCK].name));
  allTexts.push(evLocked, evOpen);

  // 8. Also check all collecting quest texts
  for (const q of COLLECT_QUESTS) {
    allTexts.push(q.title, q.ask, q.place, q.area.label, q.area.sub);
  }

  for (const text of allTexts) {
    assert.equal(BANNED.test(text), false, `HUNT.md banned word found in: "${text}"`);
  }
});

test('strict finish-first sequence: no permanent skip, legacy skipped saves are ignored while done & counts survive, and only explicit hunt=off recovers', () => {
  const api = { mountYearDoors() {}, deferYearBanner: () => false, activateYearControl() {}, places: [{ name: 'Trail to the N' }] };
  const line = buildQuestLine({ errands: ERRANDS, collectQuests: COLLECT_QUESTS, yearChapters: readYearChapters({ api, world, storage: memStore() }) });
  const pebblesQ = COLLECT_QUESTS.find((q) => q.id === 'collect-pebbles');

  // 1. Unknown / pending hunt availability is NEVER treated as off (finish first, only then next)
  const atPebbles = { seen: ['first-building', 'keck', 'advising'], accepted: ['advising'], done: ['first-building', 'keck', 'advising'] };
  for (const huntOpt of ['on', 'pending', undefined, null]) {
    assert.equal(isQuestUnavailable(pebblesQ, atPebbles, { hunt: huntOpt }), false, `hunt=${huntOpt} must not skip collect quest`);
    assert.equal(currentQuest(atPebbles, line, { hunt: huntOpt }).id, 'collect-pebbles');
    assert.deepEqual(scrollsFor(1, atPebbles, line, { hunt: huntOpt }).map((q) => q.id), ['collect-pebbles']);
    assert.deepEqual(newScrolls(1, atPebbles, line, { hunt: huntOpt }).map((q) => q.id), ['collect-pebbles']);
    const prog = questProgress(atPebbles, line, { hunt: huntOpt });
    assert.equal(prog.current.id, 'collect-pebbles');
    assert.equal(prog.total, 16);
    assert.equal(prog.label, '4 of 16');
    const carried = carryOverState(atPebbles, line, { hunt: huntOpt });
    assert.deepEqual(carried.accepted, ['collect-pebbles']);
  }

  // 2. Explicit hunt === 'off' (genuinely offline or server confirmed hunt unavailable) recovers cleanly through all 13 non-collect quests
  assert.equal(isQuestUnavailable(pebblesQ, atPebbles, { hunt: 'off' }), true);
  assert.equal(currentQuest(atPebbles, line, { hunt: 'off' }).id, 'first-meal');
  assert.deepEqual(scrollsFor(1, atPebbles, line, { hunt: 'off' }).map((q) => q.id), ['first-meal']);
  const offProg = questProgress(atPebbles, line, { hunt: 'off' });
  assert.equal(offProg.total, 13, 'offline line counts the 13 playable non-collect quests');
  assert.equal(offProg.label, '4 of 13');
  const allNonCollectDone = { seen: [], accepted: [], done: line.filter((q) => q.kind !== 'collect').map((q) => q.id) };
  assert.equal(currentQuest(allNonCollectDone, line, { hunt: 'off' }), null);
  assert.equal(questProgress(allNonCollectDone, line, { hunt: 'off' }).label, '13 of 13');

  // 3. Stale/legacy save containing `skipped` is ignored cleanly without losing completed quests or collecting counts
  const store = memStore({
    'unr.mmo.quests.v1': JSON.stringify({
      seen: ['first-building', 'keck', 'advising', 'collect-pebbles', 'first-meal'],
      accepted: ['first-meal'],
      done: ['first-building', 'keck', 'advising'],
      counts: { 'collect-pebbles': 2 },
      skipped: ['collect-pebbles'],
    }),
  });
  const loaded = loadState(store);
  assert.equal('skipped' in loaded, false, 'loadState must drop stale skipped field');
  assert.deepEqual(loaded.done, ['first-building', 'keck', 'advising']);
  assert.deepEqual(loaded.counts, { 'collect-pebbles': 2 });
  const carried = carryOverState(loaded, line, { hunt: 'on' });
  assert.equal('skipped' in carried, false);
  assert.deepEqual(carried.accepted, ['collect-pebbles'], 'unfinished collecting quest stays required before next');
  assert.deepEqual(carried.counts, { 'collect-pebbles': 2 });
  saveState({ ...carried, skipped: ['collect-pebbles'] }, store);
  assert.equal('skipped' in JSON.parse(store.getItem('unr.mmo.quests.v1')), false, 'saveState never writes skipped');

  // 4. Reconnecting online after finishing a later errand while genuinely offline preserves completed quests without corruption
  const offlineDone = {
    seen: ['first-building', 'keck', 'advising', 'first-meal'],
    accepted: ['library'],
    done: ['first-building', 'keck', 'advising', 'first-meal'],
  };
  const backOnline = carryOverState(offlineDone, line, { hunt: 'on' });
  assert.deepEqual(backOnline.done, ['first-building', 'keck', 'advising', 'first-meal'], 'completed quests stay done');
  assert.equal(currentQuest(backOnline, line, { hunt: 'on' }).id, 'collect-pebbles', 'earliest unfinished collecting quest comes first online');
  backOnline.done.push('collect-pebbles');
  assert.equal(currentQuest(backOnline, line, { hunt: 'on' }).id, 'library', 'finishing collect-pebbles skips already-done first-meal cleanly');
});

test('delayed welcome and reconnect never display, offer, persist, or grant XP for a later errand even at its target', async (t) => {
  class FakeWS {
    static all = [];
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      this.sent = [];
      FakeWS.all.push(this);
    }
    send(s) { this.sent.push(JSON.parse(s)); }
    close() { this.readyState = 3; this.onclose?.({ code: 1000 }); }
    open() { this.readyState = 1; this.onopen?.(); }
    recv(obj) { this.onmessage?.({ data: JSON.stringify(obj) }); }
    drop(code = 1006) { this.readyState = 3; this.onclose?.({ code }); }
  }
  const waitForWs = async (n) => {
    const end = Date.now() + 3000;
    while (FakeWS.all.length < n && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
    assert.ok(FakeWS.all.length >= n, `expected reconnect socket #${n}`);
    return FakeWS.all[n - 1];
  };

  const store = memStore({
    'unr.mmo.quests.v1': JSON.stringify({
      seen: ['first-building', 'keck', 'advising'],
      accepted: ['advising', 'library'], // legacy multi-quest accepted list
      done: ['first-building', 'keck', 'advising'],
    }),
  });
  const grants = [];
  const progress = { grant(amount, reason) { grants.push({ amount, reason }); } };
  const argenta = world.places.find((p) => p.name === 'Argenta Hall');
  const argentaBuilding = world.buildings.find((b) => b.id === argenta.ref);
  const playerPos = { x: argenta.x, y: 0, z: argenta.z, mode: 'walk' };

  const link = createLink({ url: 'ws://campus.local/ws', WS: FakeWS, storage: memStore(), rand: () => 0 });
  const hunt = createHunt({ net: link, progress, getPlayer: () => playerPos }, null);
  t.after(() => { link.close(); hunt.dispose(); });
  const api = { net: link, hunt: hunt.api };

  let serverHuntOn = link.state === 'online' ? !!link.hunt.on : null;
  link.on('welcome', (m) => { serverHuntOn = !!(m?.hunt && m.hunt.on === true); });
  link.on('hunt', (h) => { serverHuntOn = !!h?.on; });
  link.on('state', (s) => { if (s !== 'online') serverHuntOn = null; });
  const huntState = () => huntAvailability(api, { net: link, serverHuntOn });

  // 1. Startup before connect() AND during connecting (delayed welcome): availability is 'pending', NEVER 'off'
  assert.equal(link.state, 'connecting');
  assert.equal(huntState(), 'pending');
  let qstate = carryOverState(loadState(store), QUEST_LINE, { hunt: huntState() });
  saveState(qstate, store);
  assert.deepEqual(qstate.accepted, ['collect-pebbles'], 'carryOverState must not persist first-meal while pending');
  assert.equal(JSON.parse(store.getItem('unr.mmo.quests.v1')).accepted[0], 'collect-pebbles');

  link.connect();
  const ws1 = await waitForWs(1);
  ws1.open(); // hello sent, welcome intentionally delayed!
  assert.equal(link.state, 'connecting');
  assert.equal(huntState(), 'pending');

  // Simulate dropNew + checkErrands while standing directly at Argenta Hall (first-meal target) before welcome arrives
  const freshBeforeWelcome = newScrolls(1, qstate, QUEST_LINE, { hunt: huntState() });
  assert.deepEqual(freshBeforeWelcome.map((q) => q.id), ['collect-pebbles'], 'never offers first-meal while welcome is delayed');
  qstate.seen.push('collect-pebbles');
  qstate.accepted = ['collect-pebbles'];
  saveState(qstate, store);

  const curBeforeWelcome = currentQuest(qstate, QUEST_LINE, { hunt: huntState() });
  assert.equal(curBeforeWelcome.id, 'collect-pebbles');
  assert.equal(curBeforeWelcome.kind, 'collect');
  // Even though player stands right inside Argenta Hall, first-meal is NOT current so it cannot complete or grant XP
  assert.equal(errandReached(ERRANDS.find((e) => e.id === 'first-meal'), argenta, playerPos, { building: argentaBuilding }), true);
  assert.equal(qstate.seen.includes('first-meal'), false);
  assert.equal(qstate.accepted.includes('first-meal'), false);
  assert.equal(qstate.done.includes('first-meal'), false);
  assert.equal(grants.length, 0, 'zero XP granted for later errand while welcome is delayed');

  // 2. Delayed welcome arrives with hunt ON: collects 2 pebbles (+5 XP each), stays on collect-pebbles
  ws1.recv({ t: 'welcome', id: 1, name: 'Wolf', features: {}, count: 1, hunt: { on: true, season: null, bag: { items: {} } } });
  assert.equal(link.state, 'online');
  assert.equal(huntState(), 'on');
  assert.equal(currentQuest(qstate, QUEST_LINE, { hunt: huntState() }).id, 'collect-pebbles');

  for (let i = 1; i <= 2; i++) {
    ws1.recv({ t: 'got', k: `p${i}`, kind: 'pebble', n: i, points: 1, bag: { items: { pebble: i } } });
    const res = applyCollectPickup(qstate, 'pebble', QUEST_LINE, { hunt: huntState(), bagItems: hunt.api.bag()?.items, bagCount: i });
    assert.equal(res.matched, true);
    assert.equal(res.have, i);
    assert.equal(res.completed, false);
    saveState(qstate, store);
  }
  assert.deepEqual(grants, [{ amount: 5, reason: 'hunt' }, { amount: 5, reason: 'hunt' }]);
  assert.equal(qstate.counts['collect-pebbles'], 2);

  // 3. Transient disconnect -> retrying while standing at Argenta Hall: stays 'pending', never jumps to first-meal or corrupts counts
  ws1.drop(1006);
  assert.equal(link.state, 'retrying');
  assert.equal(huntState(), 'pending');
  assert.equal(currentQuest(qstate, QUEST_LINE, { hunt: huntState() }).id, 'collect-pebbles');
  assert.equal(qstate.counts['collect-pebbles'], 2);
  assert.equal(qstate.done.includes('first-meal'), false);

  // 4. Automatic reconnect socket opens with delayed welcome, then receives hunt ON: preserves 2/3 progress; 3rd pebble completes collect-pebbles, ONLY THEN advances to first-meal
  const ws2 = await waitForWs(2);
  ws2.open();
  assert.equal(huntState(), 'pending', 'still pending on reconnect until new welcome arrives');
  assert.equal(currentQuest(qstate, QUEST_LINE, { hunt: huntState() }).id, 'collect-pebbles');
  ws2.recv({ t: 'welcome', id: 2, name: 'Wolf', features: {}, count: 1, hunt: { on: true, season: null, bag: { items: { pebble: 2 } } } });
  assert.equal(huntState(), 'on');
  assert.equal(collectProgress(COLLECT_QUESTS[0], qstate, hunt.api.bag()?.items).have, 2);
  ws2.recv({ t: 'got', k: 'p3', kind: 'pebble', n: 3, points: 1, bag: { items: { pebble: 3 } } });
  const p3 = applyCollectPickup(qstate, 'pebble', QUEST_LINE, { hunt: huntState(), bagItems: hunt.api.bag()?.items, bagCount: 3 });
  assert.equal(p3.completed, true);
  qstate.done.push('collect-pebbles');
  assert.equal(currentQuest(qstate, QUEST_LINE, { hunt: huntState() }).id, 'first-meal', 'only after finishing collect-pebbles does first-meal become current');

  // 5. Explicit server HUNT_ENABLED=0 (non-null empty bag, on: false) AND reconnect without welcome.hunt both resolve to explicit 'off'
  ws2.recv({ t: 'welcome', id: 3, name: 'Wolf', features: {}, count: 1, hunt: { on: false, season: null, bag: { items: {} } } });
  assert.equal(huntState(), 'off', 'HUNT_ENABLED=0 with empty bag object must resolve to explicit off');
  ws2.recv({ t: 'welcome', id: 4, name: 'Wolf', features: {}, count: 1, hunt: { on: true, season: null, bag: { items: {} } } });
  assert.equal(huntState(), 'on');
  ws2.drop(1006);
  assert.equal(huntState(), 'pending');
  const ws3 = await waitForWs(3);
  ws3.open();
  ws3.recv({ t: 'welcome', id: 5, name: 'Wolf', features: {}, count: 1 }); // server restarted without hunt / hunt_error
  assert.equal(huntState(), 'off', 'reconnect welcome omitting m.hunt must resolve to explicit off despite prior link.hunt.on');

  // 6. Truly offline link (no URL) and client hunt startup failure both resolve to explicit 'off'
  const offLink = createLink({ url: null, WS: FakeWS, storage: memStore() });
  assert.equal(offLink.state, 'off');
  assert.equal(huntAvailability({ net: offLink, hunt: hunt.api }, { net: offLink }), 'off');
  assert.equal(huntAvailability({ net: link, hunt: null }, { net: link, serverHuntOn: true }), 'off');
});

test('collecting quest letter has no Skip for now action and every hunt-status note is clean and free of HUNT.md banned words', () => {
  const BANNED = /\b(prize|money|dollars?|usd|wolfbucks|wolf\s*card|win|winner|reward|gift\s*card|raffle|contest)\b/i;
  const origDoc = globalThis.document;
  const mkNode = (tag) => {
    const node = {
      tagName: tag.toUpperCase(),
      className: '',
      textContent: '',
      children: [],
      listeners: {},
      append(...kids) { for (const k of kids) if (k != null) this.children.push(typeof k === 'string' ? { textContent: k, children: [] } : k); },
      addEventListener(ev, fn) { this.listeners[ev] = fn; },
    };
    return node;
  };
  const walk = (n, out = []) => {
    out.push(n);
    for (const c of n.children || []) walk(c, out);
    return out;
  };
  globalThis.document = { createElement: (tag) => mkNode(tag), createTextNode: (t) => ({ textContent: String(t), children: [] }) };
  try {
    const q = COLLECT_QUESTS[0];
    for (const [huntStatus, canSignIn] of [['on', false], ['on', true], ['pending', false], ['off', false]]) {
      const box = questLetter(q, { done: false, placeKnown: true, collect: { have: 2, count: 3, done: false }, huntStatus, canSignIn, onShowMap: () => {} });
      const nodes = walk(box);
      const buttons = nodes.filter((n) => n.tagName === 'BUTTON');
      assert.deepEqual(buttons.map((b) => b.textContent), ['Show on map'], `only Show on map button for huntStatus=${huntStatus} canSignIn=${canSignIn}`);
      assert.equal(buttons.some((b) => /skip/i.test(b.textContent) || /\bmmo-skip\b/.test(b.className)), false);
      const note = nodes.find((n) => /\bmmo-note\b/.test(n.className))?.textContent || '';
      assert.ok(note.length > 0);
      assert.equal(BANNED.test(note), false, `banned word in letter note: "${note}"`);
      if (huntStatus === 'on' && canSignIn) assert.match(note, /sign in/i);
      if (huntStatus === 'pending') assert.match(note, /connecting/i);
      if (huntStatus === 'off') assert.match(note, /unavailable|off/i);
    }
  } finally {
    globalThis.document = origDoc;
  }
});

test('real server guest shared-IP cap (HUNT_GUESTS_PER_IP=1): excess guest sees no finds until signing in or another guest leaves', async (t) => {
  const srv = await huntServer(t, { env: { HUNT_GUESTS_PER_IP: '1', AUTH_ENABLED: '1' } });
  const pebbleSpot = huntSpots().spots.find((s) => s.kind === 'pebble');
  assert.ok(pebbleSpot);

  // Guest #1 occupies the single shared-IP guest slot and gets finds normally
  const g1 = await huntPlayer(srv);
  assert.equal(g1.w.hunt.on, true);
  await huntWalkTo(g1, pebbleSpot);
  assert.ok(g1.findAt(pebbleSpot), 'first guest on shared IP receives finds');

  // Guest #2 from the same IP gets welcome.hunt.on=true (server hides IP cap) but receives zero finds while g1 holds the slot
  const g2 = await huntPlayer(srv);
  assert.equal(g2.w.hunt.on, true);
  assert.equal(g2.w.features.auth, true);
  await huntWalkTo(g2, pebbleSpot);
  assert.equal(g2.finds().size, 0, 'excess guest past HUNT_GUESTS_PER_IP receives zero finds');

  // Signing in moves g2 to an account holder (not subject to guest IP cap), immediately restoring finds and pickups
  await huntSignIn(g2, 'wolfpack@unr.edu');
  await huntWalkTo(g2, pebbleSpot);
  const f = g2.findAt(pebbleSpot);
  assert.ok(f, 'signed-in account on the same shared campus IP receives finds immediately');
  g2.send({ t: 'pick', k: f.k });
  const got = await g2.type('got');
  assert.equal(got.kind, 'pebble');
  assert.equal(got.n, 1);

  // Also verify: when g1 leaves the single guest slot, a new guest g3 on the same IP gets finds without sign-in
  const g3 = await huntPlayer(srv);
  await huntWalkTo(g3, pebbleSpot);
  assert.equal(g3.finds().size, 0, 'g3 sees no finds while g1 holds the only guest slot');
  g1.close();
  await new Promise((r) => setTimeout(r, 150));
  await huntWalkTo(g3, pebbleSpot);
  assert.ok(g3.findAt(pebbleSpot), 'once g1 disconnects, g3 immediately receives finds on the shared IP');
});
