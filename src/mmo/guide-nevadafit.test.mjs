// Wave 3 GUIDE lane PR 1 tests: NevadaFIT first quest, August unification, persistent rereadable note,
// once-only arrival & XP idempotency, completion + next-step announcements, START onboard.done seam,
// single-marker suppression, and switch-off identity.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GUIDE } from './guide/switch.js';
import {
  NEVADAFIT_ID, NEVADAFIT_QUEST, nevadafitAsk, actionForQuest, formatCompletion,
  syncReturningNevadafit, applyAugustTick, watchOnboardDone,
} from './guide/nevadafit.js';
import {
  ERRANDS, COLLECT_QUESTS, QUEST_LINE, buildQuestLine, currentQuest, carryOverState,
  loadState, saveState, mergeQuestState, absorbQuestSave, questProgress, errandReached,
} from './quests.js';
import { resolvePlaceTarget } from './guide/target.js';
import { activeRunningYearChapter, readYearChapters, YEAR_KEYS } from './guide/year.js';
import { createWorldMarker } from './guide/marker.js';
import { questLetter } from './ui.js';
import { createProgress } from '../progress/index.js';
import { createYear } from '../year/engine.js';
import { createMarker as createYearMarker } from '../year/chapter/marker.js';

const world = JSON.parse(readFileSync(new URL('../../public/data/world.json', import.meta.url), 'utf8'));
const spawn = world.places.find((p) => p.name === 'The Quad');
const statue = world.places.find((p) => p.name === 'John Mackay');

function memStore(init = {}) {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

function mockGlobalStorage(t, init = {}) {
  const store = memStore(init);
  const orig = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: store });
  t.after(() => {
    if (orig) Object.defineProperty(globalThis, 'localStorage', orig);
    else delete globalThis.localStorage;
  });
  return store;
}

test('VITE_GUIDE switch defaults to off and leaves baseline QUEST_LINE untouched', () => {
  assert.equal(GUIDE, false);
  assert.equal(QUEST_LINE[0].id, 'first-building');
  assert.equal(QUEST_LINE.some((q) => q.id === NEVADAFIT_ID), false);
});

test('NevadaFIT loads as quest #1 with plain action text and resolves to the John Mackay statue', () => {
  const line = buildQuestLine({ firstQuests: [NEVADAFIT_QUEST], errands: ERRANDS, collectQuests: COLLECT_QUESTS });
  assert.equal(line[0].id, NEVADAFIT_ID);
  assert.equal(line[1].id, 'first-building');

  const st = { seen: [], accepted: [], done: [] };
  const cur = currentQuest(st, line);
  assert.equal(cur.id, NEVADAFIT_ID);
  assert.equal(cur.title, 'NevadaFIT');
  assert.equal(actionForQuest(cur), 'Go to the John Mackay statue');

  const tgt = resolvePlaceTarget(cur, { places: world.places }, world);
  assert.ok(tgt);
  assert.equal(tgt.kind, 'point');
  assert.equal(tgt.label, 'John Mackay statue');
  assert.equal(tgt.action, 'Go to the John Mackay statue');
  assert.equal(tgt.x, statue.x);
  assert.equal(tgt.z, statue.z);

  // Quad spawn is ~77.5 m away: never auto-completed at spawn; entering on foot completes. A broom does not.
  assert.equal(errandReached(cur, statue, { x: spawn.x, y: 0, z: spawn.z, mode: 'walk' }), false);
  assert.equal(errandReached(cur, statue, { x: statue.x + 5, y: 0, z: statue.z, mode: 'walk' }), true);
  assert.equal(errandReached(cur, statue, { x: statue.x, y: 106, z: statue.z, mode: 'broom' }, { groundY: 100 }), false, 'the broom does not finish the statue');
  assert.equal(errandReached(cur, statue, { x: statue.x, y: 130, z: statue.z, mode: 'broom' }, { groundY: 100 }), false);

  // Every subsequent quest in the line has a non-empty plain action string
  for (const q of line) {
    const act = actionForQuest(q);
    assert.ok(act.length > 5, `action text for ${q.id}`);
    assert.match(act, /^(Go to |Collect |Search |Watch )/i, `action verb for ${q.id}: "${act}"`);
  }
});

test('closing the NevadaFIT note persists dismissal without closing the quest, across reloads and two tabs', () => {
  const line = buildQuestLine({ firstQuests: [NEVADAFIT_QUEST], errands: ERRANDS, collectQuests: COLLECT_QUESTS });
  const store = memStore();

  // First entry activates NevadaFIT and player immediately dismisses the intro note
  const st1 = { seen: [NEVADAFIT_ID], accepted: [NEVADAFIT_ID], done: [], notesDismissed: [NEVADAFIT_ID] };
  assert.equal(saveState(st1, store), true);

  // Reloading restores NevadaFIT as the active quest AND remembers the note was dismissed
  const reloaded = carryOverState(loadState(store), line);
  assert.equal(currentQuest(reloaded, line).id, NEVADAFIT_ID);
  assert.deepEqual(reloaded.seen, [NEVADAFIT_ID]);
  assert.deepEqual(reloaded.accepted, [NEVADAFIT_ID]);
  assert.deepEqual(reloaded.done, []);
  assert.deepEqual(reloaded.notesDismissed, [NEVADAFIT_ID]);

  // Another tab that has not dismissed yet absorbs the dismissal via storage event without dropping active quest
  const tabB = { seen: [NEVADAFIT_ID], accepted: [NEVADAFIT_ID], done: [] };
  const absorbed = absorbQuestSave(tabB, { newValue: store.getItem('unr.mmo.quests.v1') }, store);
  assert.equal(absorbed.changed, true);
  assert.deepEqual(tabB.notesDismissed, [NEVADAFIT_ID]);
  assert.equal(currentQuest(tabB, line).id, NEVADAFIT_ID);

  // Malformed / oversized notesDismissed values are clamped and sanitized cleanly
  const badStore = memStore({
    'unr.mmo.quests.v1': JSON.stringify({
      seen: [NEVADAFIT_ID],
      accepted: [NEVADAFIT_ID],
      done: [],
      notesDismissed: [null, 42, '', 'x'.repeat(100), NEVADAFIT_ID, NEVADAFIT_ID],
    }),
  });
  const cleaned = loadState(badStore);
  assert.deepEqual(cleaned.notesDismissed, [NEVADAFIT_ID]);

  // Empty notesDismissed is omitted from JSON so legacy save format stays clean
  const plainStore = memStore();
  saveState({ seen: ['first-building'], accepted: ['first-building'], done: [] }, plainStore);
  assert.equal('notesDismissed' in JSON.parse(plainStore.getItem('unr.mmo.quests.v1')), false);
});

test('Quest Log / Quest Letter rereads the NevadaFIT note and action objective both while active and after completion', () => {
  const origDoc = globalThis.document;
  const mkNode = (tag) => ({
    tagName: tag.toUpperCase(), className: '', textContent: '', children: [],
    append(...kids) { for (const k of kids) if (k != null) this.children.push(typeof k === 'string' ? { textContent: k, children: [] } : k); },
    addEventListener() {},
  });
  const walk = (n, out = []) => { out.push(n); for (const c of n.children || []) walk(c, out); return out; };
  globalThis.document = { createElement: (tag) => mkNode(tag), createTextNode: (t) => ({ textContent: String(t), children: [] }) };
  try {
    for (const done of [false, true]) {
      const box = questLetter(NEVADAFIT_QUEST, {
        done, placeKnown: true, distance: 78, action: actionForQuest(NEVADAFIT_QUEST), onShowMap: () => {},
      });
      const text = walk(box).map((n) => n.textContent).join(' ');
      assert.match(text, /NevadaFIT/);
      assert.match(text, /required one-credit program/i);
      assert.match(text, /Go to the John Mackay statue/);
      if (done) assert.match(text, /Finished\./);
    }
  } finally {
    globalThis.document = origDoc;
  }
});

test('completion is once-only across re-entry, reload, and two tabs, and announces the next step', () => {
  const line = buildQuestLine({ firstQuests: [NEVADAFIT_QUEST], errands: ERRANDS, collectQuests: COLLECT_QUESTS });
  const store = memStore();
  const progress = createProgress({ world }, [], { storage: store, locks: null, on() {}, hidden: () => false });
  const st = { seen: [NEVADAFIT_ID], accepted: [NEVADAFIT_ID], done: [], notesDismissed: [NEVADAFIT_ID] };

  // First completion pays +60 XP once
  const paid1 = progress.pay('quest:' + NEVADAFIT_ID, NEVADAFIT_QUEST.xp, 'quest', NEVADAFIT_QUEST.title);
  progress.save();
  st.done.push(NEVADAFIT_ID);
  st.accepted = [];
  saveState(st, store);
  assert.equal(paid1, true);
  assert.equal(progress.level, 2); // 60 XP fills level 1 (40 + 20*1 = 60)

  const nextQ = currentQuest(st, line);
  assert.equal(nextQ.id, 'first-building');
  const ann = formatCompletion(NEVADAFIT_QUEST, nextQ, { paid: paid1, xp: NEVADAFIT_QUEST.xp, leveledTo: 2 });
  assert.equal(ann.title, 'NevadaFIT');
  assert.equal(ann.xpText, '+60 XP · Level 2');
  assert.equal(ann.nextLine, 'Next: Go to Morrill Hall');
  assert.match(ann.toastText, /Quest complete: NevadaFIT/);
  assert.match(ann.toastText, /Next: Go to Morrill Hall/);

  // Re-entry or reload in same or new tab NEVER re-grants XP or re-offers NevadaFIT
  const paid2 = progress.pay('quest:' + NEVADAFIT_ID, NEVADAFIT_QUEST.xp, 'quest', NEVADAFIT_QUEST.title);
  assert.equal(paid2, false);
  const reloadedProgress = createProgress({ world }, [], { storage: store, locks: null, on() {}, hidden: () => false });
  assert.equal(reloadedProgress.pay('quest:' + NEVADAFIT_ID, NEVADAFIT_QUEST.xp, 'quest', NEVADAFIT_QUEST.title), false);
  assert.equal(reloadedProgress.level, 2);

  const reloadedQuests = carryOverState(loadState(store), line);
  assert.equal(currentQuest(reloadedQuests, line).id, 'first-building');
  const prog = questProgress(reloadedQuests, line);
  assert.equal(prog.current.id, 'first-building');
  assert.deepEqual(prog.finished.map((q) => q.id), [NEVADAFIT_ID]);
});

test('August: Move-in unification: tick 0 presents as NevadaFIT, relaxedArrival never stalls at 0 m after flight/jump, and only ONE marker renders', (t) => {
  mockGlobalStorage(t);
  const year = createYear({ relaxedArrival: true });
  const ticks = [];
  year.addEventListener('tick', ({ detail }) => ticks.push(detail.ticks));
  year.start('argenta', 'engineering');

  // Verify August tick 0 is unified with NevadaFIT under guideMode: true
  const api = { mountYearDoors() {}, deferYearBanner: () => true, places: world.places, yearEvents: year };
  const running0 = activeRunningYearChapter({ api, world, guideMode: true });
  assert.ok(running0);
  assert.equal(running0.title, 'NevadaFIT');
  assert.equal(running0.unifiedFirst, true);
  assert.equal(actionForQuest(running0), 'Go to the John Mackay statue');
  assert.match(running0.ask, /Argenta Hall/);
  assert.match(running0.ask, /NevadaFIT/);

  // Jump / broom dismount right next to the statue (where legacy engine trapped player for 60 m + >25 m exit):
  // High airborne overflight does NOT complete; landing on foot or low broom inside the ring completes IMMEDIATELY once!
  year.jump();
  year.sample({ x: statue.x, z: statue.z, onFoot: false, airborne: true, lowBroom: false, nowMs: 1000, inside: true, outside: false, sunset: false });
  assert.equal(year.state.ticks, 0, 'high airborne overflight must not complete');
  year.sample({ x: statue.x, z: statue.z, onFoot: true, airborne: false, lowBroom: false, nowMs: 1200, inside: true, outside: false, sunset: false });
  assert.equal(year.state.ticks, 1, 'entering/standing on foot at John Mackay statue completes tick 0 immediately');
  assert.deepEqual(ticks, [1]);

  // Re-sampling at the statue does NOT advance tick 1 (now targeting Engineering building)
  year.sample({ x: statue.x, z: statue.z, onFoot: true, airborne: false, lowBroom: false, nowMs: 2000, inside: false, outside: true, sunset: false });
  assert.equal(year.state.ticks, 1);

  // Next active target is now Engineering building with concise non-truncating action wording
  const running1 = activeRunningYearChapter({ api, world, guideMode: true });
  assert.equal(running1.title, 'August: Move-in');
  assert.equal(actionForQuest(running1), 'Go to Pennington Engineering');
  const ann = formatCompletion(NEVADAFIT_QUEST, running1, { paid: true, xp: 60, leveledTo: 2 });
  assert.equal(ann.nextLine, 'Next: Go to Pennington Engineering');
  assert.doesNotMatch(ann.nextLine, /August: Move-in/);

  // Single 3D marker check: year marker hides when _guideHandlesYearMarker is true, while unified world marker draws!
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1440 / 900, 0.3, 30000);
  camera.position.set(statue.x, 4, statue.z + 25);
  camera.lookAt(statue.x, 2, statue.z);
  camera.updateMatrixWorld();
  const engine = {
    scene, camera, playing: true,
    player: { x: statue.x, z: statue.z + 25, heading: 0, mode: 'walk' },
    ctx: { THREE, world, heightAt: () => 0, waterAt: () => false, nightFactor: () => 0 },
    _guideHandlesYearMarker: () => true,
  };
  const yrMarker = createYearMarker(engine);
  yrMarker.draw({ x: statue.x, z: statue.z, top: null });
  assert.equal(yrMarker.stats().visible, false, 'turquoise year marker suppressed under VITE_GUIDE=1');

  const mmoMarker = createWorldMarker(engine, null, { unifiedYear: true });
  mmoMarker.update(0.016, resolvePlaceTarget(running0, api, world));
  assert.equal(mmoMarker.stats().visible, true, 'single unified gold world marker renders for year target');
  assert.equal(mmoMarker.stats().drawCalls, 4);
  yrMarker.dispose();
  mmoMarker.dispose();
});

test('START ↔ GUIDE seam (watchOnboardDone): waits while onboarding is active, fires once on onboard.done, fires immediately when absent', () => {
  // 1. Absent api.onboard -> immediate
  let count = 0;
  watchOnboardDone({}, {}, () => { count++; });
  assert.equal(count, 1);

  // 2. Active onboarding -> waits until onboard.done, fires strictly once even if multiple channels fire
  const events = new EventTarget();
  const engineEvents = new EventTarget();
  let cb = null;
  const ob = {
    active: true,
    done: false,
    events,
    onDone(fn) { cb = fn; return () => { cb = null; }; },
  };
  const received = [];
  watchOnboardDone({ onboard: ob, events: engineEvents }, { events: engineEvents }, (d) => received.push(d));
  assert.equal(received.length, 0, 'must wait while START onboarding is active');

  ob.active = false;
  ob.done = true;
  const payload = { name: 'Wolf', tutorial: 'done' };
  cb?.(payload);
  events.dispatchEvent(new CustomEvent('onboard.done', { detail: payload }));
  engineEvents.dispatchEvent(new CustomEvent('onboard.done', { detail: payload }));
  assert.equal(received.length, 1, 'must fire strictly once');
  assert.deepEqual(received[0], payload);

  // 3. Already done -> fires immediately
  let countDone = 0;
  watchOnboardDone({ onboard: { active: false, done: true, state: () => payload } }, {}, () => { countDone++; });
  assert.equal(countDone, 1);
});

test('readYearChapters under guideMode enriches started August with NevadaFIT, never rewrites unstarted August, and respects nevadafitDone', () => {
  const api = { mountYearDoors() {}, deferYearBanner: () => true, activateYearControl() {}, places: world.places };

  // 1. Unstarted August (no save) MUST NOT be rewritten into a duplicate NevadaFIT quest or draw a 3D beacon
  const unstarted = readYearChapters({ api, world, storage: memStore(), guideMode: true });
  assert.equal(unstarted[0].id, 'year-august');
  assert.equal(unstarted[0].started, false);
  assert.equal(unstarted[0].title, 'First Year · August: Move-in');
  assert.equal(unstarted[0].xp, 0);
  assert.equal(!!unstarted[0].unifiedFirst, false);
  assert.match(unstarted[0].ask, /Start this chapter from the start screen/i);
  assert.equal(resolvePlaceTarget(unstarted[0], api, world)?.unifiedMarker, false);

  // 2. Started August at tick 0 with nevadafitDone=false unifies with NevadaFIT
  const store = memStore({
    [YEAR_KEYS.august]: JSON.stringify({ hall: 'sierra', college: 'science', ticks: 0, doneDate: null }),
  });
  const chapters = readYearChapters({ api, world, storage: store, guideMode: true, nevadafitDone: false });
  assert.equal(chapters[0].title, 'NevadaFIT');
  assert.equal(chapters[0].unifiedFirst, true);
  assert.equal(chapters[0].xp, 60);
  assert.match(chapters[0].ask, /Sierra Hall/);
  assert.equal(nevadafitAsk().includes('required one-credit program'), true);

  // 3. Started August at tick 0 when nevadafitDone=true stays August: Move-in without unifiedFirst or duplicate 60 XP
  const afterDone = readYearChapters({ api, world, storage: store, guideMode: true, nevadafitDone: true });
  assert.equal(afterDone[0].title, 'August: Move-in');
  assert.equal(!!afterDone[0].unifiedFirst, false);
  assert.equal(afterDone[0].xp, 0);
  assert.equal(afterDone[0].action, 'Go to the John Mackay statue');

  // 4. Started August at ticks 1-3 does not repeat the already-completed John Mackay statue instruction in q.ask
  const midStore = memStore({
    [YEAR_KEYS.august]: JSON.stringify({ hall: 'sierra', college: 'science', ticks: 1, doneDate: null }),
  });
  const midChapters = readYearChapters({ api, world, storage: midStore, guideMode: true, nevadafitDone: true });
  assert.doesNotMatch(midChapters[0].ask, /John Mackay statue/i);
  assert.match(midChapters[0].ask, /Sierra Hall/);
});

test('returning saves with August ticks >= 1 or finished August carry NevadaFIT silently as done with 0 XP', () => {
  const line = buildQuestLine({ firstQuests: [NEVADAFIT_QUEST], errands: ERRANDS, collectQuests: COLLECT_QUESTS });
  for (const aug of [
    { hall: 'argenta', college: 'engineering', ticks: 1, doneDate: null },
    { hall: 'argenta', college: 'engineering', ticks: 4, doneDate: '2026-12-04' },
  ]) {
    const qstate = { seen: [], accepted: [], done: [] };
    const changed = syncReturningNevadafit(qstate, { aug, sept: null, oct: null });
    assert.equal(changed, true);
    assert.equal(qstate.done.includes(NEVADAFIT_ID), true);
    const carried = carryOverState(qstate, line);
    assert.equal(currentQuest(carried, line).id, 'first-building');

    // Marking carried quests paid grants 0 XP and blocks future duplicate payment
    const store = memStore();
    const progress = createProgress({ world }, [], { storage: store, locks: null, on() {}, hidden: () => false });
    for (const id of carried.done) progress.pay('quest:' + id, 0, 'carried');
    assert.equal(progress.level, 1);
    assert.equal(progress.pay('quest:' + NEVADAFIT_ID, 60, 'quest', 'NevadaFIT'), false);
  }
});

test('applyAugustTick emits nevadafit and year-august strictly once, handles unsure college copy, and suppresses overlap on tick 4', () => {
  const store = memStore();
  const progress = createProgress({ world }, [], { storage: store, locks: null, on() {}, hidden: () => false });
  const payQuest = (q) => progress.pay('quest:' + q.id, q.xp, 'quest', q.title);

  // Case A: Player already finished NevadaFIT in free walk, then runs August tick 0 -> 1
  const qstateA = { seen: [NEVADAFIT_ID], accepted: [], done: [NEVADAFIT_ID] };
  progress.pay('quest:' + NEVADAFIT_ID, 60, 'quest', 'NevadaFIT');
  const rA = applyAugustTick({ hall: 'argenta', college: 'engineering', ticks: 1 }, qstateA, {
    payQuest,
    nextQuest: () => ({ id: 'year-august', title: 'August: Move-in', action: 'Go to William Pennington Engineering Building' }),
  });
  assert.equal(rA.handled, true);
  assert.equal(rA.alreadyDone, true);
  assert.equal(rA.paid, false);
  assert.equal(rA.emitQuestId, null, 'must NOT re-emit nevadafit completion event');
  assert.equal(rA.announcement.title, 'John Mackay statue');
  assert.equal(rA.announcement.xpText, '');

  // Case B: Fresh August tick 1 fires once; second duplicate tick 1 (e.g. second tab) does NOT re-emit or re-pay
  const storeB = memStore();
  const progB = createProgress({ world }, [], { storage: storeB, locks: null, on() {}, hidden: () => false });
  const qstateB = { seen: [], accepted: [], done: [] };
  const rB1 = applyAugustTick({ hall: 'argenta', college: 'unsure', ticks: 1 }, qstateB, {
    payQuest: (q) => progB.pay('quest:' + q.id, q.xp, 'quest', q.title),
    nextQuest: () => ({ id: 'year-august', title: 'August: Move-in', action: 'Go to Pennington Student Achievement Center' }),
  });
  assert.equal(rB1.alreadyDone, false);
  assert.equal(rB1.paid, true);
  assert.equal(rB1.emitQuestId, NEVADAFIT_ID);
  assert.equal(rB1.announcement.title, 'NevadaFIT');

  const rB1Dup = applyAugustTick({ hall: 'argenta', college: 'unsure', ticks: 1 }, qstateB, {
    payQuest: (q) => progB.pay('quest:' + q.id, q.xp, 'quest', q.title),
  });
  assert.equal(rB1Dup.alreadyDone, true);
  assert.equal(rB1Dup.paid, false);
  assert.equal(rB1Dup.emitQuestId, null);

  // Case C: Tick 2 with college === 'unsure' uses Advising Center copy
  const rB2 = applyAugustTick({ hall: 'argenta', college: 'unsure', ticks: 2 }, qstateB);
  assert.equal(rB2.announcement.title, 'Advising Center');
  assert.match(rB2.announcement.fact, /Advising Center/);

  // Case D: Tick 4 emits year-august once, hides .mmo-qdone so .yr-done-wrap never overlaps, and never re-emits on replay
  const rB4 = applyAugustTick({ hall: 'argenta', college: 'unsure', ticks: 4, doneDate: '2026-12-05' }, qstateB);
  assert.equal(rB4.emitQuestId, 'year-august');
  assert.equal(rB4.showCard, false);
  assert.equal(rB4.scheduleNext, true);
  const rB4Replay = applyAugustTick({ hall: 'argenta', college: 'unsure', ticks: 4, doneDate: '2026-12-05' }, qstateB);
  assert.equal(rB4Replay.emitQuestId, null, 'replaying August tick 4 must not re-emit year-august');
});

test('relaxedArrival keeps sawOutside for Pack Place (tick 2) so reloading at Argenta Hall door never auto-completes', (t) => {
  mockGlobalStorage(t, {
    [YEAR_KEYS.august]: JSON.stringify({ hall: 'argenta', college: 'engineering', ticks: 2, doneDate: null }),
  });
  const year = createYear({ relaxedArrival: true });
  year.resume();
  assert.equal(year.state.ticks, 2);

  // Standing inside Pack Place box at Argenta door right after reload -> must NOT auto-complete
  year.sample({ x: 0, z: 0, onFoot: true, airborne: false, lowBroom: false, nowMs: 1000, inside: true, outside: false, sunset: false });
  assert.equal(year.state.ticks, 2, 'reloading inside Pack Place box at Argenta door must not auto-complete tick 2');

  // Walking outside the box then re-entering completes tick 2 once
  year.sample({ x: 30, z: 0, onFoot: true, airborne: false, lowBroom: false, nowMs: 2000, inside: false, outside: true, sunset: false });
  assert.equal(year.state.ticks, 2);
  year.sample({ x: 0, z: 0, onFoot: true, airborne: false, lowBroom: false, nowMs: 3000, inside: true, outside: false, sunset: false });
  assert.equal(year.state.ticks, 3, 'entering Pack Place from outside completes tick 2 cleanly');

  // Multi-tab sync with relaxedArrival: if Tab A already walked further (tick 2), Tab B adopts via 'sync' without ceremony
  const shared = memStore();
  const tabA = createYear({ storage: shared, relaxedArrival: true });
  const tabB = createYear({ storage: shared, relaxedArrival: true });
  let ticksA = 0, ticksB = 0, syncsB = 0;
  tabA.addEventListener('tick', () => { ticksA++; });
  tabB.addEventListener('tick', () => { ticksB++; });
  tabB.addEventListener('sync', () => { syncsB++; });
  tabA.start('argenta', 'engineering');
  tabB.resume();
  syncsB = 0; // ignore initial resume sync
  tabA.sample({ x: 0, z: 0, onFoot: true, nowMs: 1000, inside: true, outside: false, sunset: false }); // tick 1
  tabA.sample({ x: 10, z: 0, onFoot: true, nowMs: 1500, inside: true, outside: false, sunset: false }); // tick 2
  tabB.sample({ x: 0, z: 0, onFoot: true, nowMs: 1200, inside: true, outside: false, sunset: false }); // stale tab B at tick 0 -> adopts tick 2
  assert.equal(ticksA, 2);
  assert.equal(ticksB, 0, 'stale tab B must not emit duplicate tick when Tab A is already further ahead');
  assert.equal(syncsB, 1, 'stale tab B adopts tick 2 via sync');
  assert.equal(tabB.state.ticks, 2);
});

test('activeRunningYearChapter under guideMode prefers live api.yearEvents.state over stale localStorage', (t) => {
  mockGlobalStorage(t, {
    [YEAR_KEYS.august]: JSON.stringify({ hall: 'argenta', college: 'engineering', ticks: 0, doneDate: null }),
  });
  // Simulate storage write failure where live in-memory year state already moved to tick 1
  const api = {
    mountYearDoors() {},
    deferYearBanner: () => true,
    places: world.places,
    yearEvents: { state: { hall: 'argenta', college: 'engineering', ticks: 1, doneDate: null } },
  };
  const running = activeRunningYearChapter({ api, world, guideMode: true });
  assert.ok(running);
  assert.equal(running.ticks, 1);
  assert.equal(running.target.label, 'Pennington Engineering');
});

test('watchOnboardDone waits for onDone even before active flips and attaches zero listeners when onDone fires synchronously', () => {
  let addCalls = 0;
  let removeCalls = 0;
  const trackedTarget = {
    addEventListener() { addCalls++; },
    removeEventListener() { removeCalls++; },
  };
  // 1. Synchronous onDone leaves zero listeners attached on tracked targets
  let fired = 0;
  watchOnboardDone(
    { onboard: { active: false, done: false, events: trackedTarget, onDone(fn) { fn({ reason: 'returning' }); return () => {}; } } },
    { events: trackedTarget },
    () => { fired++; },
  );
  assert.equal(fired, 1);
  assert.equal(addCalls, 0, 'synchronous onDone must not attach any listeners afterward');
  assert.equal(removeCalls, 0);

  // 2. Async onDone with active: false, done: false waits cleanly instead of firing early
  let delayedCb = null;
  let delayedFired = 0;
  watchOnboardDone(
    { onboard: { active: false, done: false, events: trackedTarget, onDone(fn) { delayedCb = fn; return () => {}; } } },
    { events: trackedTarget },
    () => { delayedFired++; },
  );
  assert.equal(delayedFired, 0, 'must wait when onDone is provided and done is false');
  assert.ok(addCalls > 0);
  delayedCb({ reason: 'completed' });
  assert.equal(delayedFired, 1);
  assert.equal(removeCalls, addCalls, 'every attached listener must be removed on completion');
});

test('syncReturningNevadafit handles September/October live sync and guide-quest.css uses descendant .mmo-in-duel selectors', () => {
  const qstate = { seen: [], accepted: [], done: [] };
  assert.equal(syncReturningNevadafit(qstate, null, { month: 2, ticks: 0 }), true);
  assert.equal(qstate.done.includes(NEVADAFIT_ID), true);

  const css = readFileSync(new URL('./guide/guide-quest.css', import.meta.url), 'utf8');
  assert.match(css, /\.mmo-on\.mmo-guide-v3 \.mmo-in-duel \.mmo-qnote/);
  assert.match(css, /\.mmo-on\.mmo-guide-v3 \.mmo-in-duel \.mmo-qdone/);
  assert.doesNotMatch(css, /\.mmo-on\.mmo-guide-v3\.mmo-in-duel/);
});
