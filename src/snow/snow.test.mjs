// Client snowball unit tests: carry count, pile depletion & regrowth, snow season & First Year warm-month rule,
// no-throw-on-click across looks, hold-F aim/charge/throw, duels (SNOW-API), ballistics, and net bridge.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  SNOW_CLIENT_CONSTS,
  SNOW_PILES,
  createSessionTally,
  createCarryTracker,
  createPileStore,
  createDuelSession,
  evaluateSnowSeason,
  readFirstYearState,
  titleForHits,
  chargeToSpeed,
  computeFreeThrowVelocity,
  solveThrowToPoint,
  findSoftAimTarget,
  sampleArcPoints,
} from './state.js';
import { createSnowNet, installSnowSocketHook } from './net.js';
import { createSnowSystem } from './system.js';
import { createSnowPoseController } from './pose.js';
import './throw2.test.mjs';

// A scoop never runs ahead of the clock, so a test that packs a snowball lets the clock move with its steps.
// `fn(step)` runs on a clock that starts `spanMs` in the past; `step(n, dt)` moves it and updates the system n times.
// (In the past: when the real clock is back afterwards, time has not gone backwards for the system.)
function onMovingClock(sys, spanMs, fn) {
  const orig = performance.now;
  let t = orig.call(performance) - spanMs - 100;
  performance.now = () => t;
  try { return fn((n, dt = 0.05) => { for (let i = 0; i < n; i++) { t += dt * 1000; sys.update(dt); } }); } finally { performance.now = orig; }
}

test('carry count starts at 0, caps strictly at 5, and blocks throws at 0', () => {
  const carry = createCarryTracker(5);
  assert.equal(carry.count, 0);
  assert.equal(carry.max, 5);
  assert.equal(carry.canThrow(), false);
  assert.equal(carry.canGather(), true);
  assert.equal(carry.spend(), false);

  for (let i = 1; i <= 5; i++) {
    const res = carry.add(1);
    assert.equal(res.count, i);
    assert.equal(res.changed, true);
  }
  assert.equal(carry.canGather(), false);
  assert.equal(carry.canThrow(), true);

  // Attempting to exceed 5 is clamped
  const overflow = carry.add(3);
  assert.equal(overflow.count, 5);
  assert.equal(overflow.changed, false);

  // Spending decrements down to 0 and stops cleanly
  for (let i = 4; i >= 0; i--) {
    assert.equal(carry.spend(), true);
    assert.equal(carry.count, i);
  }
  assert.equal(carry.spend(), false);
  assert.equal(carry.count, 0);
});

test('snow pile depletion shrinks stock & visualFill, rejects empty scoops, and regrows over time', () => {
  const store = createPileStore(SNOW_PILES, 12);
  const pile = store.get('quad-spawn-edge');
  assert.ok(pile);
  assert.equal(pile.stock, 8);
  assert.equal(pile.visualFill, 1);

  // Deplete all 8 snowballs
  for (let i = 0; i < 8; i++) {
    assert.equal(store.deplete(pile.id, 1), true);
  }
  assert.equal(pile.stock, 0);
  assert.equal(store.deplete(pile.id, 1), false, 'empty pile must not deplete further');

  // Visual fill eases downward toward 0 as pile shrinks
  for (let i = 0; i < 30; i++) store.update(0.05, { regrowLocally: false });
  assert.ok(pile.visualFill < 0.05, `expected shrunken visualFill near 0, got ${pile.visualFill}`);

  // nearestAvailable skips depleted pile even when standing right on it
  const avail = store.nearestAvailable(pile.x, pile.z, 20);
  assert.ok(avail && avail.pile.id !== pile.id, 'nearestAvailable must skip depleted pile');

  // After 12s regrow interval, 1 snowball grows back and visualFill rises
  store.update(12.0, { regrowLocally: true });
  assert.equal(pile.stock, 1);
  for (let i = 0; i < 20; i++) store.update(0.05, { regrowLocally: false });
  assert.ok(pile.visualFill > 0.1, 'visualFill grows back as pile regrows');

  // Full regrowth caps at maxStock
  store.update(120.0, { regrowLocally: true });
  assert.equal(pile.stock, pile.maxStock);
});

test('snow season rule stays active in every month (First Year & free walking) and scales loose drift density', () => {
  // Winter months (Nov-Mar): active with full loose drifts
  for (const m of [11, 12, 1, 2, 3]) {
    const r = evaluateSnowSeason({ month: m, weatherCode: 0 });
    assert.equal(r.active, true, `month ${m} should have snow`);
    assert.equal(r.winter, true);
    assert.equal(r.driftDensity, 'full');
    assert.equal(r.reason, 'calendar_winter');
  }

  // Warm months (Apr-Oct) clear: snow piles & controls stay active, loose drifts are thin
  for (const m of [4, 5, 6, 7, 8, 9, 10]) {
    const r = evaluateSnowSeason({ month: m, weatherCode: 0 });
    assert.equal(r.active, true, `warm month ${m} clear keeps piles & controls active`);
    assert.equal(r.winter, false);
    assert.equal(r.driftDensity, 'thin');
    assert.equal(r.reason, 'warm_thin');
  }

  // Warm month with live/override snow weather (WMO 71-77, 85, 86) upgrades to full winter drifts
  for (const code of [71, 73, 75, 85, 86]) {
    const r = evaluateSnowSeason({ month: 8, weatherCode: code });
    assert.equal(r.active, true, `snow weather ${code} should enable snow`);
    assert.equal(r.winter, true);
    assert.equal(r.driftDensity, 'full');
    assert.equal(r.reason, 'weather_snow');
  }

  // Inside First Year August / September / October chapters: piles & controls stay active with thin drifts
  // in clear weather, and upgrade to full winter drifts when live/override snow weather is active!
  const augClear = evaluateSnowSeason({ month: 12, weatherCode: 0, firstYearActive: true, firstYearMonth: 'August' });
  assert.equal(augClear.active, true);
  assert.equal(augClear.winter, false);
  assert.equal(augClear.driftDensity, 'thin');
  assert.equal(augClear.reason, 'year_warm_thin');
  assert.equal(augClear.month, 8);

  const augSnow = evaluateSnowSeason({ month: 12, weatherCode: 75, firstYearActive: true, firstYearMonth: 'August' });
  assert.equal(augSnow.active, true);
  assert.equal(augSnow.winter, true);
  assert.equal(augSnow.driftDensity, 'full');
  assert.equal(augSnow.reason, 'weather_snow');
  assert.equal(augSnow.month, 8);

  const sep = evaluateSnowSeason({ month: 12, weatherCode: 0, firstYearActive: true, firstYearMonth: 'September' });
  assert.equal(sep.active, true);
  assert.equal(sep.driftDensity, 'thin');
  assert.equal(sep.reason, 'year_warm_thin');

  // Inside a First Year winter chapter (e.g. January): active with full winter drifts
  const jan = evaluateSnowSeason({ month: 7, weatherCode: 0, firstYearActive: true, firstYearMonth: 'January' });
  assert.equal(jan.active, true);
  assert.equal(jan.winter, true);
  assert.equal(jan.driftDensity, 'full');
  assert.equal(jan.reason, 'year_winter');

  // First Year start (Great Basin Hall) & route to John Mackay statue have nearby verified piles
  const gbPile = SNOW_PILES.find((p) => p.id === 'great-basin-court');
  assert.ok(gbPile, 'great-basin-court pile must exist near Great Basin Hall');
  assert.ok(Math.hypot(gbPile.x - (-77.5), gbPile.z - 357.1) < 16, 'Great Basin pile within immediate sight of door');
  assert.ok(SNOW_PILES.some((p) => p.id === 'great-basin-east'), 'mid-walk pile toward Mackay exists');
  assert.ok(SNOW_PILES.some((p) => p.id === 'roberta-barnes-lawn'), 'Roberta Barnes lawn pile exists');
  assert.ok(SNOW_PILES.some((p) => p.id === 'mackay-statue-lawn'), 'Mackay statue lawn pile exists');

  // readFirstYearState reads api.deferYearBanner() + .yr-hud .yr-month cleanly
  const mockDoc = {
    querySelector(sel) {
      if (sel === '.yr-hud') {
        return {
          hidden: false,
          querySelector: (s) => (s === '.yr-month' ? { textContent: 'August' } : null),
        };
      }
      return null;
    },
  };
  const fy = readFirstYearState({ deferYearBanner: () => true }, mockDoc);
  assert.deepEqual(fy, { active: true, month: 8, monthName: 'August' });
  const fyOff = readFirstYearState({ deferYearBanner: () => false }, { querySelector: () => ({ hidden: true }) });
  assert.equal(fyOff.active, false);
});

test('snowball duel session (SNOW-API): first to 3, 90s timer, 3 start snowballs, hit/win/lose/abort events', () => {
  const evs = [];
  const d1 = createDuelSession({ opponentId: 'player:42', firstTo: 3, seconds: 90, startSnowballs: 3 });
  assert.equal(d1.handle.active, true);
  assert.equal(d1.handle.startSnowballs, 3);
  assert.equal(d1.handle.firstTo, 3);
  d1.handle.on('hit', (e) => evs.push(['hit', e.by, e.score.self, e.score.opponent]));
  d1.handle.on('win', (e) => evs.push(['win', e.reason, e.score.self, e.score.opponent]));

  d1.recordHit('self');
  d1.recordHit('opponent');
  d1.recordHit('self');
  d1.recordHit('self');
  assert.equal(d1.handle.active, false);
  assert.deepEqual(evs, [
    ['hit', 'self', 1, 0],
    ['hit', 'opponent', 1, 1],
    ['hit', 'self', 2, 1],
    ['hit', 'self', 3, 1],
    ['win', 'score', 3, 1],
  ]);

  // Timer expiry tie -> abort('tie')
  const tieEvs = [];
  const d2 = createDuelSession({ opponentId: 'npc:morrill-tour-guide', firstTo: 3, seconds: 90 });
  d2.handle.on('abort', (e) => tieEvs.push(e.reason));
  d2.recordHit('self');
  d2.recordHit('opponent');
  d2.update(90);
  assert.equal(d2.handle.active, false);
  assert.deepEqual(tieEvs, ['tie']);

  // Timer expiry leader -> lose('time')
  const loseEvs = [];
  const d3 = createDuelSession({ opponentId: 'snowbot:quad-alex', firstTo: 3, seconds: 90 });
  d3.handle.on('lose', (e) => loseEvs.push(e.reason));
  d3.recordHit('opponent');
  d3.update(90);
  assert.deepEqual(loseEvs, ['time']);
});

test('click or tap on the 3D scene canvas NEVER throws in Student or Adventurer looks, and F requires snowballs', () => {
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const winListeners = new Map();
  const canvasListeners = new Map();

  const makeTarget = (map) => ({
    addEventListener(ev, fn) {
      if (!map.has(ev)) map.set(ev, new Set());
      map.get(ev).add(fn);
    },
    removeEventListener(ev, fn) {
      map.get(ev)?.delete(fn);
    },
    dispatch(ev, payload) {
      for (const fn of [...(map.get(ev) || [])]) fn(payload);
    },
  });

  const winTarget = makeTarget(winListeners);
  const canvasTarget = makeTarget(canvasListeners);

  globalThis.window = {
    addEventListener: winTarget.addEventListener,
    removeEventListener: winTarget.removeEventListener,
  };
  globalThis.document = {
    activeElement: null,
    querySelector: () => null,
  };

  try {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 500);
    camera.position.set(139.9, 20.5, 504);
    camera.lookAt(139.9, 19.5, 520);
    camera.updateMatrixWorld(true);

    const avatarGroup = new THREE.Group();
    scene.add(avatarGroup);
    let isAdventurer = false;
    let firstYearActive = false;

    const fakeEngine = {
      playing: true,
      params: new URLSearchParams('snowmonth=12'),
      scene,
      camera,
      renderer: { domElement: canvasTarget },
      events: new EventTarget(),
      player: { x: 139.9, y: 18, z: 507.3, heading: -Math.PI / 2, speed: 0, mode: 'walk' },
      avatar: { object: avatarGroup },
      adventurer: () => isAdventurer,
      atmosphere: { getState: () => ({ weather: { code: 0 } }) },
      ctx: {
        THREE,
        scene,
        quality: 'low',
        heightAt: () => 18,
        normalAt: () => new THREE.Vector3(0, 1, 0),
        renoNow: () => new Date('2026-12-03T18:00:00Z'),
        events: new EventTarget(),
      },
    };
    const fakeApi = {
      deferYearBanner: () => firstYearActive,
      getYearMonth: () => (firstYearActive ? 'August' : null),
    };

    const sys = createSnowSystem(fakeEngine, fakeApi);

    // 1. Canvas has ZERO click-to-throw pointer listeners attached by snow!
    assert.equal(canvasListeners.get('pointerdown')?.size || 0, 0, 'snow must not bind pointerdown on 3D canvas');
    assert.equal(canvasListeners.get('pointerup')?.size || 0, 0, 'snow must not bind pointerup on 3D canvas');

    // 2. Starts at 0 snowballs: holding F with 0 snowballs does NOT start aiming or throw
    assert.equal(sys.api.carryCount, 0);
    winTarget.dispatch('keydown', { code: 'KeyF', repeat: false, preventDefault() {} });
    assert.equal(sys.api.getState().aiming, false, 'holding F with 0 snowballs must not enter aim');
    winTarget.dispatch('keyup', { code: 'KeyF', preventDefault() {} });
    assert.equal(sys.api.getState().activeBalls, 0);

    // 3. Walk beside a real snow pile (quad-spawn-edge at 136.0, 511.2) and scoop 1 real snowball (~1.5s)
    fakeEngine.player.x = 136.6;
    fakeEngine.player.z = 510.8;
    sys.update(0.05);
    onMovingClock(sys, 1700, (step) => {
      winTarget.dispatch('keydown', { code: 'KeyX', repeat: false, preventDefault() {} });
      step(34);
      winTarget.dispatch('keyup', { code: 'KeyX', preventDefault() {} });
    });
    sys.update(0.05);
    assert.equal(sys.api.carryCount, 1, 'real scoop at snow pile should pack 1 snowball');

    // 4. Even while carrying snowballs, clicking/tapping the scene NEVER throws in Student or Adventurer looks
    for (const advMode of [false, true]) {
      isAdventurer = advMode;
      for (const [pointerType, button] of [['mouse', 0], ['mouse', 2], ['touch', 0]]) {
        canvasTarget.dispatch('pointerdown', { pointerId: 1, pointerType, button, clientX: 600, clientY: 400 });
        canvasTarget.dispatch('pointerup', { type: 'pointerup', pointerId: 1, pointerType, button, clientX: 600, clientY: 400 });
      }
    }
    sys.update(0.05);
    assert.equal(sys.api.carryCount, 1, 'clicking/tapping the scene must never spend a snowball');
    assert.equal(sys.api.getState().activeBalls, 0, 'clicking/tapping the scene must never spawn a projectile');

    // 5. Holding F with snowballs enters aim (longer hold = higher charge), releasing throws on release frame
    winTarget.dispatch('keydown', { code: 'KeyF', repeat: false, preventDefault() {} });
    assert.equal(sys.api.getState().aiming, true);
    sys.update(0.05);
    const shortCharge = sys.api.getState().charge;
    for (let i = 0; i < 12; i++) sys.update(0.05);
    const longCharge = sys.api.getState().charge;
    assert.ok(longCharge > shortCharge, `expected longer hold to increase charge (${longCharge} > ${shortCharge})`);
    winTarget.dispatch('keyup', { code: 'KeyF', preventDefault() {} });
    assert.equal(sys.api.getState().throwing, true);
    // Advance past release frame (0.26s) and complete throw follow-through (0.72s)
    for (let i = 0; i < 16; i++) sys.update(0.05);
    assert.equal(sys.api.carryCount, 0, 'throw consumes exactly 1 snowball on release frame');
    assert.equal(sys.api.getState().activeBalls, 1, 'throw spawns 1 flying snowball on release frame');
    assert.equal(sys.api.getState().throwing, false, 'throw follow-through completes cleanly');

    // 4. First Year August chapter keeps piles, controls, duels active while switching loose drifts to thin!
    firstYearActive = true;
    assert.equal(sys.api.isSnowSeason(), true);
    assert.equal(sys.api.seasonActive, true);
    assert.equal(sys.api.getState().driftDensity, 'thin');
    assert.equal(sys.api.canDuel('player:42'), true);
    assert.equal(scene.getObjectByName('snow:ground-piles').visible, true);
    assert.equal(scene.getObjectByName('snow:ground-drifts-thin').visible, true);
    assert.equal(scene.getObjectByName('snow:ground-drifts').visible, false);
    assert.equal(scene.getObjectByName('snow:quad-arena').visible, true);

    // 5. Holding X across 2 consecutive snowballs at Great Basin pile stays crouched without standing between balls
    const gbPile = SNOW_PILES.find((p) => p.id === 'great-basin-court');
    fakeEngine.player.x = gbPile.x;
    fakeEngine.player.z = gbPile.z + 1.2;
    sys.update(0.05);
    // Advance 3.3 s (2 full snowballs packed continuously with KeyX held)
    onMovingClock(sys, 3300, (step) => {
      winTarget.dispatch('keydown', { code: 'KeyX', repeat: false, preventDefault() {} });
      step(66);
    });
    assert.equal(sys.api.carryCount, 2, 'holding X for ~3.2s packs 2 snowballs cleanly in August at Great Basin pile');
    winTarget.dispatch('keyup', { code: 'KeyX', preventDefault() {} });
    for (let i = 0; i < 10; i++) sys.update(0.05);
    assert.equal(sys.api.getState().gathering, false);

    sys.dispose();
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
  }
});

test('session tally tracks streaks, titles, gathered count, and neutral campus vs target counts', () => {
  const tally = createSessionTally();
  assert.equal(tally.snapshot().title, 'Warming Up');
  assert.equal(tally.snapshot().hits, 0);

  tally.recordGather();
  tally.recordGather();
  assert.equal(tally.snapshot().gathered, 2);

  tally.recordThrow();
  const r1 = tally.recordHit('target');
  assert.equal(r1.newTitle, 'First Flake');
  assert.equal(tally.snapshot().targetHits, 1);
  assert.equal(tally.snapshot().campusHits, 0);
  assert.equal(tally.snapshot().streak, 1);

  tally.recordThrow();
  tally.recordHit('campus');
  tally.recordThrow();
  const r3 = tally.recordHit('campus');
  assert.equal(r3.newTitle, 'Quad Pelter');
  assert.equal(r3.streakMilestone, 3);
  assert.equal(tally.snapshot().hits, 3);
  assert.equal(tally.snapshot().campusHits, 2);
  assert.equal(tally.snapshot().targetHits, 1);
  assert.equal(tally.snapshot().bestStreak, 3);

  tally.recordMiss();
  assert.equal(tally.snapshot().streak, 0);
  assert.equal(tally.snapshot().bestStreak, 3);
  assert.equal(tally.snapshot().title, 'Quad Pelter');

  assert.equal(titleForHits(25), 'Abominable Thrower');
});

test('ballistic throw solver lands on target and longer charge throws farther', () => {
  const o = [140, 19.35, 507];
  const tgt = [140, 19.1, 523]; // 16m south
  const v = solveThrowToPoint(o, tgt, chargeToSpeed(0.4));
  const spd = Math.hypot(v[0], v[1], v[2]);
  assert.ok(spd >= SNOW_CLIENT_CONSTS.minSpeed && spd <= SNOW_CLIENT_CONSTS.maxSpeed);

  const tFlight = 16 / Math.hypot(v[0], v[2]);
  const endY = o[1] + v[1] * tFlight - 0.5 * SNOW_CLIENT_CONSTS.gravity * tFlight * tFlight;
  assert.ok(Math.abs(endY - tgt[1]) < 0.05, `expected arc to hit target Y, got ${endY} vs ${tgt[1]}`);

  const shortV = computeFreeThrowVelocity(0, 0, 1, 0.0);
  const longV = computeFreeThrowVelocity(0, 0, 1, 1.0);
  const shortArc = sampleArcPoints([0, 1.5, 0], shortV, () => 0, 14);
  const longArc = sampleArcPoints([0, 1.5, 0], longV, () => 0, 14);
  assert.ok(longArc.landing[2] > shortArc.landing[2] + 10, `longer hold must throw much farther (${longArc.landing[2]} vs ${shortArc.landing[2]})`);
  assert.ok(Math.hypot(...longV) <= SNOW_CLIENT_CONSTS.maxSpeed + 0.01);
});

test('soft aim assist locks onto valid forward target and ignores behind/out-of-cone targets', () => {
  const origin = [0, 1.35, 0];
  const aimDir = [0, 0, 1];
  const cands = [
    { id: 'behind', kind: 'ambient', x: 0, y: 1.15, z: -8 },
    { id: 'wide', kind: 'ambient', x: 10, y: 1.15, z: 10 },
    { id: 'good', kind: 'target', x: 0.8, y: 1.15, z: 12 },
  ];
  const lock = findSoftAimTarget(origin, aimDir, cands);
  assert.equal(lock?.id, 'good');

  const arc = sampleArcPoints(origin, [0, 6, 15], () => 0, 12);
  assert.equal(arc.points.length, 12);
  assert.ok(arc.landing[2] > 5);
});

test('snow net bridge handles carry/pile/gather/duel frames and stale self-opt acks', () => {
  const sent = [];
  let onMsgCb = null;
  const events = [];
  const fakeEngine = { net: { selfId: 10, state: 'online' } };
  const bridge = createSnowNet(fakeEngine, {
    onConfig: (c) => events.push(['cfg', c]),
    onSelfOpt: (on) => events.push(['sopt', on]),
    onCarrySync: (n) => events.push(['carry', n]),
    onPileSync: (p) => events.push(['pile', p.pid, p.stock]),
    onRemoteGather: (m) => events.push(['gather', m.id, m.op, m.pid]),
    onRemoteThrow: (m) => events.push(['throw', m.id, m.s]),
    onServerHit: (m) => events.push(['hit', m.from, m.tid]),
  }, {
    send: (obj) => { sent.push(obj); return true; },
    onMessage: (cb) => { onMsgCb = cb; return () => { onMsgCb = null; }; },
  });

  assert.equal(bridge.serverEnabled, false);
  bridge.sendThrow([0, 1.35, 0], [0, 5, 14]);
  assert.equal(sent.length, 0);

  onMsgCb({ t: 'snow_cfg', on: true, opt: false, carry: 0, maxCarry: 5, piles: [['quad-spawn-edge', 6]] });
  assert.equal(bridge.serverEnabled, true);
  assert.equal(bridge.online, true);
  assert.deepEqual(sent[0], { t: 'snow_opt', on: true, seq: 1 });
  onMsgCb({ t: 'snow_opt', id: 10, on: true, seq: 1 });

  // Gather, duel, throw, hit outbound frames
  assert.equal(bridge.sendGather('start', 'quad-spawn-edge'), true);
  assert.deepEqual(sent.at(-1), { t: 'snow_gather', op: 'start', pid: 'quad-spawn-edge' });
  assert.equal(bridge.sendGather('done', 'quad-spawn-edge'), true);
  assert.equal(bridge.sendDuel(42), true);
  assert.deepEqual(sent.at(-1), { t: 'snow_duel', opp: 42 });

  const seq = bridge.sendThrow([140.123, 19.345, 507.89], [1.23, 6.45, 14.56]);
  assert.equal(sent.at(-1).t, 'snow_throw');
  assert.equal(sent.at(-1).s, seq);

  bridge.sendHit(42, seq, [141.5, 19.2, 520.4]);
  assert.equal(sent.at(-1).t, 'snow_hit');

  // Inbound carry/pile/gather/throw/hit dispatch
  onMsgCb({ t: 'snow_carry', n: 3 });
  onMsgCb({ t: 'snow_pile', pid: 'quad-spawn-edge', stock: 5 });
  onMsgCb({ t: 'snow_gather', id: 42, op: 'start', pid: 'quad-spawn-edge' });
  onMsgCb({ t: 'snow_throw', id: 42, s: 7, o: [140, 19, 520], v: [0, 5, -14] });
  onMsgCb({ t: 'snow_hit', from: 10, tid: 42, s: seq, p: [141.5, 19.2, 520.4] });
  assert.ok(events.some((e) => e[0] === 'carry' && e[1] === 3));
  assert.ok(events.some((e) => e[0] === 'pile' && e[1] === 'quad-spawn-edge' && e[2] === 5));
  assert.ok(events.some((e) => e[0] === 'gather' && e[1] === 42 && e[2] === 'start'));
  assert.ok(events.some((e) => e[0] === 'throw' && e[1] === 42));
  assert.ok(events.some((e) => e[0] === 'hit' && e[1] === 10 && e[2] === 42));

  // Rapid local off (seq 2) -> on (seq 3) -> off (seq 4): stale ack for seq 3 ignored
  events.length = 0;
  bridge.sendOpt(false);
  bridge.sendOpt(true);
  bridge.sendOpt(false);
  assert.deepEqual(sent.at(-1), { t: 'snow_opt', on: false, seq: 4 });
  onMsgCb({ t: 'snow_opt', id: 10, on: true, seq: 3 });
  assert.equal(events.some((e) => e[0] === 'sopt' && e[1] === true), false);
  onMsgCb({ t: 'snow_opt', id: 10, on: false, seq: 4 });
  assert.equal(events.some((e) => e[0] === 'sopt' && e[1] === false), true);

  // While opted out, sendGather/sendDuel/sendThrow/sendHit emit nothing
  const beforeMuted = sent.length;
  assert.equal(bridge.sendGather('start', 'quad-spawn-edge'), false);
  assert.equal(bridge.sendDuel(42), false);
  bridge.sendThrow([140, 19.3, 507], [0, 5, 14]);
  assert.equal(bridge.sendHit(42, seq, [141.5, 19.2, 520.4]), false);
  assert.equal(sent.length, beforeMuted);

  bridge.dispose();
});

test('snow net bridge queues withdrawal when socket buffer > 64 KiB and delivers it on drain', async () => {
  const prevWS = globalThis.WebSocket;
  const sentFrames = [];
  let createdWs = null;
  class FakeWS {
    constructor(url) {
      this.url = url;
      this.readyState = 1;
      this.bufferedAmount = 0;
      this._listeners = new Map();
      createdWs = this;
    }
    addEventListener(ev, fn) {
      if (!this._listeners.has(ev)) this._listeners.set(ev, []);
      this._listeners.get(ev).push(fn);
    }
    send(str) {
      sentFrames.push(JSON.parse(str));
    }
  }
  globalThis.WebSocket = FakeWS;
  try {
    installSnowSocketHook();
    const url = 'ws://127.0.0.1:8769/ws-drain-test';
    const ws = new globalThis.WebSocket(url);
    assert.ok(createdWs);

    const listeners = new Map();
    const fakeEngine = {
      _netUrl: url,
      net: {
        selfId: 10,
        state: 'online',
        on(ev, fn) {
          if (!listeners.has(ev)) listeners.set(ev, []);
          listeners.get(ev).push(fn);
          return () => {};
        },
      },
    };
    const emitMsg = (m) => { for (const fn of listeners.get('message') || []) fn(m); };

    const bridge = createSnowNet(fakeEngine, {});
    emitMsg({ t: 'snow_cfg', on: true, opt: false });
    assert.deepEqual(sentFrames.at(-1), { t: 'snow_opt', on: true, seq: 1 });

    ws.bufferedAmount = 65537;
    const immediate = bridge.sendOpt(false);
    assert.equal(immediate, false);
    assert.equal(bridge.hasPendingOpt, true);
    assert.equal(sentFrames.length, 1);

    ws.bufferedAmount = 0;
    await new Promise((r) => setTimeout(r, 80));
    assert.deepEqual(sentFrames.at(-1), { t: 'snow_opt', on: false, seq: 2 });
    assert.equal(bridge.hasPendingOpt, true);

    const countBeforeRetry = sentFrames.length;
    await new Promise((r) => setTimeout(r, 290));
    assert.ok(sentFrames.length > countBeforeRetry);
    assert.deepEqual(sentFrames.at(-1), { t: 'snow_opt', on: false, seq: 2 });

    emitMsg({ t: 'snow_opt', id: 10, on: false, seq: 2 });
    assert.equal(bridge.hasPendingOpt, false);

    bridge.dispose();
  } finally {
    globalThis.WebSocket = prevWS;
  }
});

test('snow net bridge never lets opt-in overtake unconfirmed withdrawal (backpressure & reconnect)', async () => {
  const sent = [];
  const listeners = new Map();
  let allowSend = true;
  const fakeEngine = {
    net: {
      selfId: 10,
      state: 'online',
      on(ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
        return () => {};
      },
    },
  };
  const emit = (ev, val) => { for (const fn of listeners.get(ev) || []) fn(val); };

  const bridge = createSnowNet(fakeEngine, {}, {
    send: (obj) => {
      if (!allowSend) return false;
      sent.push(obj);
      return true;
    },
    onMessage: (cb) => fakeEngine.net.on('message', cb),
    retryAckMs: 40,
  });

  emit('message', { t: 'snow_cfg', on: true, opt: false });
  assert.deepEqual(sent.at(-1), { t: 'snow_opt', on: true, seq: 1 });
  emit('message', { t: 'snow_opt', id: 10, on: true, seq: 1 });
  assert.equal(bridge.hasPendingOpt, false);

  allowSend = false;
  bridge.sendOpt(false);
  bridge.sendOpt(true);
  assert.equal(bridge.hasPendingOpt, true);

  allowSend = true;
  bridge.flushPending();
  assert.deepEqual(sent.slice(1), [{ t: 'snow_opt', on: false, seq: 2 }]);

  const lenBeforeMuted = sent.length;
  bridge.sendThrow([0, 1.35, 0], [0, 5, 14]);
  assert.equal(bridge.sendHit(42, 1, [0, 1.2, 10]), false);
  assert.equal(sent.length, lenBeforeMuted);

  emit('message', { t: 'snow_opt', id: 10, on: false, seq: 2 });
  assert.deepEqual(sent.at(-1), { t: 'snow_opt', on: true, seq: 3 });
  emit('message', { t: 'snow_opt', id: 10, on: true, seq: 3 });
  assert.equal(bridge.hasPendingOpt, false);

  allowSend = false;
  bridge.sendOpt(false);
  bridge.sendOpt(true);
  const countBeforeReconnect = sent.length;
  fakeEngine.net.state = 'offline';
  emit('state', 'offline');
  fakeEngine.net.state = 'online';
  allowSend = true;
  emit('state', 'online');
  emit('message', { t: 'snow_cfg', on: true, opt: false });
  const afterReconnect = sent.slice(countBeforeReconnect);
  assert.equal(afterReconnect.length, 1);
  assert.equal(afterReconnect[0].t, 'snow_opt');
  assert.equal(afterReconnect[0].on, false);
  const wSeq = afterReconnect[0].seq;
  emit('message', { t: 'snow_opt', id: 10, on: false, seq: wSeq });
  assert.equal(sent.at(-1).on, true);
  assert.ok(sent.at(-1).seq > wSeq);
  emit('message', { t: 'snow_opt', id: 10, on: true, seq: sent.at(-1).seq });
  assert.equal(bridge.hasPendingOpt, false);

  bridge.dispose();
});

test('continuous crouch-pack stays crouched across two consecutive balls, grows visible ball between hands, and rises once on release', () => {
  const scene = new THREE.Scene();
  const root = new THREE.Group();
  // Minimal Rocketbox skeleton hierarchy with pelvis + arms + hands + legs
  const pelvis = new THREE.Bone(); pelvis.name = 'Bip01_Pelvis'; pelvis.position.set(0, 0.92, 0);
  const spine = new THREE.Bone(); spine.name = 'Bip01_Spine'; spine.position.set(0, 0.14, 0);
  const spine1 = new THREE.Bone(); spine1.name = 'Bip01_Spine1'; spine1.position.set(0, 0.16, 0);
  const spine2 = new THREE.Bone(); spine2.name = 'Bip01_Spine2'; spine2.position.set(0, 0.16, 0);
  const neck = new THREE.Bone(); neck.name = 'Bip01_Neck'; neck.position.set(0, 0.14, 0);
  const head = new THREE.Bone(); head.name = 'Bip01_Head'; head.position.set(0, 0.12, 0);
  const lUpper = new THREE.Bone(); lUpper.name = 'Bip01_L_UpperArm'; lUpper.position.set(-0.2, 0.08, 0);
  const lFore = new THREE.Bone(); lFore.name = 'Bip01_L_Forearm'; lFore.position.set(0, -0.28, 0);
  const lHand = new THREE.Bone(); lHand.name = 'Bip01_L_Hand'; lHand.position.set(0, -0.26, 0);
  const rUpper = new THREE.Bone(); rUpper.name = 'Bip01_R_UpperArm'; rUpper.position.set(0.2, 0.08, 0);
  const rFore = new THREE.Bone(); rFore.name = 'Bip01_R_Forearm'; rFore.position.set(0, -0.28, 0);
  const rHand = new THREE.Bone(); rHand.name = 'Bip01_R_Hand'; rHand.position.set(0, -0.26, 0);
  pelvis.add(spine); spine.add(spine1); spine1.add(spine2); spine2.add(neck, lUpper, rUpper);
  neck.add(head); lUpper.add(lFore); lFore.add(lHand); rUpper.add(rFore); rFore.add(rHand);
  root.add(pelvis);
  scene.add(root);

  const pose = createSnowPoseController({ THREE });
  let completed = 0;
  function startNext() {
    pose.startScoop(root, {
      duration: 1.5,
      continuous: true,
      onDone: () => {
        completed++;
        if (completed < 2) startNext();
        else pose.endScoopHold(root);
      },
    });
  }
  startNext();

  const ballScalesCycle1 = [];
  const ballScalesCycle2 = [];
  let minWeightDuringHold = 1;

  // Step 3.0s across two full balls (60 steps x 50ms)
  for (let i = 0; i < 60; i++) {
    pelvis.position.set(0, 0.92, 0); // simulate avatar idle reset each frame
    pose.update(0.05);
    const t = (i + 1) * 0.05;
    const clip = pose.getActiveClip(root);
    if (t >= 0.30 && t <= 2.95) {
      assert.ok(clip && clip.kind === 'scoop', `must stay in scoop clip at t=${t.toFixed(2)}s`);
      minWeightDuringHold = Math.min(minWeightDuringHold, clip.crouchWeight);
      assert.ok(pelvis.position.y < 0.55, `pelvis must stay crouched (y=${pelvis.position.y.toFixed(2)}) at t=${t.toFixed(2)}s`);
    }
    const held = pose.computeHeldBall(root, { out: new THREE.Vector3() });
    if (held) {
      if (t <= 1.5) ballScalesCycle1.push(held.scale);
      else ballScalesCycle2.push(held.scale);
    }
  }
  assert.equal(completed, 2);
  assert.ok(minWeightDuringHold >= 0.99, `crouchWeight must never dip between ball 1 and ball 2 (min=${minWeightDuringHold})`);
  assert.ok(ballScalesCycle1.length >= 10 && Math.max(...ballScalesCycle1) > Math.min(...ballScalesCycle1) * 1.8, 'ball 1 visibly grows between hands');
  assert.ok(ballScalesCycle2.length >= 10 && Math.max(...ballScalesCycle2) > Math.min(...ballScalesCycle2) * 1.8, 'ball 2 visibly grows between hands');

  // After release/full, blends smoothly out over ~0.30 s (not instant 1-frame snap!)
  pose.update(0.05);
  const midExit = pose.getActiveClip(root);
  assert.ok(midExit && midExit.exiting && midExit.crouchWeight > 0.5 && midExit.crouchWeight < 1.0, 'smooth stand-up blend after release');
  for (let i = 0; i < 10; i++) pose.update(0.05);
  assert.equal(pose.getActiveClip(root), null, 'clip cleans up cleanly after smooth rise');
  pose.dispose();
});

test('online gather release and re-press before a delayed server rejection never stalls the next scoop', () => {
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevWS = globalThis.WebSocket;
  const sentFrames = [];
  const netListeners = new Map();
  const winListeners = new Map();

  const makeTarget = (map) => ({
    addEventListener(ev, fn) {
      if (!map.has(ev)) map.set(ev, new Set());
      map.get(ev).add(fn);
    },
    removeEventListener(ev, fn) {
      map.get(ev)?.delete(fn);
    },
    dispatch(ev, payload) {
      for (const fn of [...(map.get(ev) || [])]) fn(payload);
    },
  });

  const winTarget = makeTarget(winListeners);
  globalThis.window = {
    addEventListener: winTarget.addEventListener,
    removeEventListener: winTarget.removeEventListener,
  };
  globalThis.document = { activeElement: null, querySelector: () => null };

  const wsUrl = 'ws://test-snow-delayed-reject.local/ws';
  class FakeWS {
    constructor(url) {
      this.url = url;
      this.readyState = 1;
      this.bufferedAmount = 0;
    }
    addEventListener() {}
    send(str) {
      sentFrames.push(JSON.parse(str));
    }
  }
  globalThis.WebSocket = FakeWS;

  try {
    installSnowSocketHook();
    new globalThis.WebSocket(wsUrl);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 500);
    camera.position.set(136, 20, 488);
    camera.lookAt(135.5, 18.5, 486);
    camera.updateMatrixWorld(true);
    const avatarGroup = new THREE.Group();
    scene.add(avatarGroup);

    const emitNet = (ev, payload) => {
      for (const fn of [...(netListeners.get(ev) || [])]) fn(payload);
    };

    const fakeEngine = {
      playing: true,
      params: new URLSearchParams('snowmonth=12'),
      scene,
      camera,
      renderer: { domElement: makeTarget(new Map()) },
      events: new EventTarget(),
      player: { x: 136.5, y: 18, z: 486.0, heading: Math.PI, speed: 0, mode: 'walk' },
      avatar: { object: avatarGroup },
      adventurer: () => false,
      atmosphere: { getState: () => ({ weather: { code: 0 } }) },
      _netUrl: wsUrl,
      net: {
        selfId: 10,
        state: 'online',
        players: new Map(),
        on(ev, fn) {
          if (!netListeners.has(ev)) netListeners.set(ev, new Set());
          netListeners.get(ev).add(fn);
          return () => netListeners.get(ev)?.delete(fn);
        },
      },
      ctx: {
        THREE,
        scene,
        quality: 'low',
        heightAt: () => 18,
        normalAt: () => new THREE.Vector3(0, 1, 0),
        renoNow: () => new Date('2026-12-03T18:00:00Z'),
        events: new EventTarget(),
      },
    };

    const sys = createSnowSystem(fakeEngine, {});
    // Bring online snow channel up with snow_cfg + self opt-in ack
    emitNet('message', { t: 'snow_cfg', on: true, opt: false, carry: 0, maxCarry: 5, piles: [] });
    const optReq = sentFrames.find((f) => f.t === 'snow_opt');
    assert.ok(optReq, 'client sends initial snow_opt');
    emitNet('message', { t: 'snow_opt', id: 10, on: true, seq: optReq.seq });

    // Cycle 1: hold KeyX for full 1.5 s so client sends snow_gather done & waits on pendingOnlineGather
    const pressX = () => winTarget.dispatch('keydown', { code: 'KeyX', repeat: false, preventDefault() {} });
    const releaseX = () => winTarget.dispatch('keyup', { code: 'KeyX', preventDefault() {} });

    onMovingClock(sys, 1600, (step) => {
      pressX();
      assert.equal(sys.api.getState().gathering, true, 'cycle 1 starts on KeyX down');
      step(32);
    });
    assert.equal(sys.api.getState().gathering, false, 'cycle 1 finished locally and awaits server reply');
    const doneFrames1 = sentFrames.filter((f) => f.t === 'snow_gather' && f.op === 'done');
    assert.equal(doneFrames1.length, 1, 'sent done for cycle 1');

    // Release KeyX, advance past 4,001 ms on a still-live connection, then re-press KeyX BEFORE server rejection arrives
    releaseX();
    const startsBeforeRePress = sentFrames.filter((f) => f.t === 'snow_gather' && f.op === 'start').length;
    const origPerfNow = performance.now;
    const baseNow = origPerfNow.call(performance);
    Object.defineProperty(performance, 'now', { value: () => baseNow + 4001, configurable: true });
    try {
      sys.update(0.05);
      pressX();
      assert.equal(
        sentFrames.filter((f) => f.t === 'snow_gather' && f.op === 'start').length,
        startsBeforeRePress,
        'must NOT send an overlapping start frame before pending done reply settles (even past 4 s on live connection)',
      );
      assert.equal(sys.api.getState().gathering, false, 'serialized behind pending reply');
    } finally {
      Object.defineProperty(performance, 'now', { value: origPerfNow, configurable: true });
    }

    // Delayed rejection arrives for cycle 1 -> clears pendingOnlineGather and cleanly launches cycle 2!
    onMovingClock(sys, 1600, (step) => {
      emitNet('message', { t: 'snow_carry', n: 0, gather: false, pid: 'quad-north-lawn', stock: 8 });
      assert.equal(sys.api.getState().gathering, true, 'queued KeyX hold cleanly starts cycle 2 after rejection');
      assert.equal(
        sentFrames.filter((f) => f.t === 'snow_gather' && f.op === 'start').length,
        startsBeforeRePress + 1,
        'exactly one serialized start sent for cycle 2',
      );

      // Cycle 2 runs to completion (never stalls at 100%) and sends a second done frame
      step(32);
    });
    assert.equal(sys.api.getState().gathering, false, 'cycle 2 completed cleanly without stalling');
    const doneFrames2 = sentFrames.filter((f) => f.t === 'snow_gather' && f.op === 'done');
    assert.equal(doneFrames2.length, 2, 'sent done for cycle 2');

    // Server confirms cycle 2 -> carry advances to 1
    emitNet('message', { t: 'snow_carry', n: 1, gather: true, pid: 'quad-north-lawn', stock: 7 });
    assert.equal(sys.api.getState().carry, 1);

    releaseX();
    sys.dispose();
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
    globalThis.WebSocket = prevWS;
  }
});

// ==== fix/snow-pose: gather/pack, aim and throw look (pose.js, vfx.js) — appended block ====
import {
  packBallScale,
  PACK_START,
  PACK_END,
  SCOOP_DIG_END,
  THROW_RELEASE_K,
  THROW_WINDUP_END_K,
  throwPhase,
  throwPoseTargets,
  aimPoseTargets,
} from './pose.js';
import { createSnowVFX } from './vfx.js';

// A Rocketbox-like body with legs (thighs hang off Bip01_Spine, as in the real rig); every bone's rest pose is kept
// so each frame can start from it the way the body's own animation does.
function makePoseRig() {
  const scene = new THREE.Scene();
  const root = new THREE.Group();
  const bones = [];
  const mk = (name, x, y, z, parent) => {
    const b = new THREE.Bone(); b.name = name; b.position.set(x, y, z);
    (parent || root).add(b); bones.push(b); return b;
  };
  const pelvis = mk('Bip01_Pelvis', 0, 0.95, 0);
  const spine = mk('Bip01_Spine', 0, 0.10, 0, pelvis);
  const spine1 = mk('Bip01_Spine1', 0, 0.12, 0, spine);
  const spine2 = mk('Bip01_Spine2', 0, 0.14, 0, spine1);
  const neck = mk('Bip01_Neck', 0, 0.16, 0, spine2);
  mk('Bip01_Head', 0, 0.10, 0, neck);
  const lUp = mk('Bip01_L_UpperArm', -0.19, 0.12, 0, spine2);
  const lFo = mk('Bip01_L_Forearm', 0, -0.28, 0, lUp);
  mk('Bip01_L_Hand', 0, -0.25, 0, lFo);
  const rUp = mk('Bip01_R_UpperArm', 0.19, 0.12, 0, spine2);
  const rFo = mk('Bip01_R_Forearm', 0, -0.28, 0, rUp);
  mk('Bip01_R_Hand', 0, -0.25, 0, rFo);
  for (const [s, x] of [['L', -0.1], ['R', 0.1]]) {
    const th = mk(`Bip01_${s}_Thigh`, x, -0.08, 0, spine);
    const ca = mk(`Bip01_${s}_Calf`, 0, -0.44, 0.0, th);
    mk(`Bip01_${s}_Foot`, 0, -0.42, 0, ca);
  }
  // a slight knee bend in the rest pose, so the leg solver has a bend direction
  root.getObjectByName('Bip01_L_Calf').position.z = -0.02;
  root.getObjectByName('Bip01_R_Calf').position.z = -0.02;
  scene.add(root);
  const rest = bones.map((b) => [b.position.clone(), b.quaternion.clone()]);
  root.updateMatrixWorld(true);
  const reset = () => { bones.forEach((b, i) => { b.position.copy(rest[i][0]); b.quaternion.copy(rest[i][1]); }); root.updateMatrixWorld(true); };
  const get = (n) => root.getObjectByName(n);
  const local = (v) => root.worldToLocal(v.clone());
  return { scene, root, reset, get, local };
}

test('pack: the ball between the hands grows monotonically over the pack phase and ends at full size', () => {
  assert.equal(packBallScale(0), 0, 'no ball while the hands dig');
  assert.ok(packBallScale(SCOOP_DIG_END) > 0, 'a clump appears when the hands leave the snow');
  let prev = 0;
  for (let i = 0; i <= 200; i++) {
    const u = PACK_START + (PACK_END - PACK_START) * (i / 200);
    const s = packBallScale(u);
    assert.ok(s >= prev - 1e-12, `never shrinks (u=${u.toFixed(3)})`);
    prev = s;
  }
  assert.equal(packBallScale(PACK_END), 1, 'full size at the end of the pack');
  assert.ok(packBallScale(PACK_START) <= 0.35, 'starts small');

  // through the controller, on a body: the drawn ball grows, sits between the palms and reaches full size
  const R = makePoseRig();
  const pose = createSnowPoseController({ THREE });
  pose.startScoop(R.root, { duration: 1.5 });
  const scales = [];
  for (let t = 0; t < 1.5 - 1e-6; t += 0.05) {
    R.reset();
    pose.update(0.05);
    const clip = pose.getActiveClip(R.root);
    if (!clip) break;
    const u = clip.age / clip.duration;
    const held = pose.computeHeldBall(R.root, { out: new THREE.Vector3() });
    if (u >= PACK_START && u < PACK_END) {
      assert.ok(held, `ball drawn while packing (u=${u.toFixed(2)})`);
      scales.push(held.scale);
      const l = pose.getHandWorldPosition(R.root, 'left', new THREE.Vector3());
      const r = pose.getHandWorldPosition(R.root, 'right', new THREE.Vector3());
      assert.ok(held.pos.distanceTo(l.clone().add(r).multiplyScalar(0.5)) < 1e-6, 'ball centred between the palms');
      const c = R.local(held.pos);
      assert.ok(c.z < -0.2, `ball held out in front of the body (z=${c.z.toFixed(2)})`);
    }
  }
  for (let i = 1; i < scales.length; i++) assert.ok(scales[i] >= scales[i - 1] - 1e-9, 'drawn scale never shrinks while packing');
  assert.ok(scales.length >= 8 && scales[scales.length - 1] > 0.95 && scales[0] < 0.6, `grows from small to full (${scales[0]} -> ${scales[scales.length - 1]})`);
  pose.dispose();
});

test('throw: wind-up takes the hand behind the shoulder before the release; free arm counter-swings; feet stay put', () => {
  // pure keys: backswing past the aim pose, release high and in front, counter-swing of the left arm
  const aim = aimPoseTargets(0.5);
  const wind = throwPoseTargets(THROW_WINDUP_END_K, 0.5);
  const rel = throwPoseTargets(THROW_RELEASE_K, 0.5);
  assert.ok(wind.rh[2] > aim.rh[2] + 0.1, 'wind-up draws the hand further back than the aim pose');
  assert.ok(rel.rh[2] < -0.3 && rel.rh[1] > 1.5, 'release high and in front of the head');
  assert.ok(wind.lh[2] < -0.5 && rel.lh[2] > 0, 'free arm reaches forward in the wind-up and pulls back through the release');
  assert.ok(wind.chest < aim.chest && rel.chest > 0, 'chest coils in the wind-up and turns through at the release');

  const R = makePoseRig();
  const pose = createSnowPoseController({ THREE });
  R.reset();
  const footL0 = R.get('Bip01_L_Foot').getWorldPosition(new THREE.Vector3());
  const footR0 = R.get('Bip01_R_Foot').getWorldPosition(new THREE.Vector3());
  for (let i = 0; i < 6; i++) { R.reset(); pose.applyAimPose(R.root, 0.5, 1); pose.update(0.05); }
  let behind = false;
  let released = null;
  let heldBefore = null;
  let maxSlip = 0;
  const releaseAt = SNOW_CLIENT_CONSTS.throwReleaseAtS;
  pose.startThrow(R.root, {
    charge: 0.5,
    duration: SNOW_CLIENT_CONSTS.throwClipDurationS,
    releaseAt,
    onRelease: () => { released = pose.getHandWorldPosition(R.root, 'right', new THREE.Vector3()); },
  });
  for (let i = 0; i < 40 && pose.getActiveClip(R.root); i++) {
    R.reset();
    pose.update(0.02);
    const clip = pose.getActiveClip(R.root);
    const held = pose.computeHeldBall(R.root, { out: new THREE.Vector3() });
    if (clip && clip.age < releaseAt) {
      assert.ok(held, 'ball in the throwing hand before the release');
      const hand = pose.getHandWorldPosition(R.root, 'right', new THREE.Vector3());
      assert.ok(held.pos.distanceTo(hand) < 1e-9, 'held ball is drawn at the right palm');
      heldBefore = held.pos.clone();
      const sh = R.local(R.get('Bip01_R_UpperArm').getWorldPosition(new THREE.Vector3()));
      if (R.local(hand).z > sh.z + 0.15) behind = true;
    }
    if (clip && clip.age >= releaseAt) assert.equal(held, null, 'no ball in the hand from the release frame on (it is flying)');
    maxSlip = Math.max(maxSlip,
      R.get('Bip01_L_Foot').getWorldPosition(new THREE.Vector3()).distanceTo(footL0),
      R.get('Bip01_R_Foot').getWorldPosition(new THREE.Vector3()).distanceTo(footR0));
  }
  assert.ok(behind, 'hand goes behind the shoulder plane during the wind-up');
  assert.ok(released && heldBefore, 'released once');
  assert.ok(released.distanceTo(heldBefore) < 0.6, 'release point follows on from the last held position');
  assert.ok(maxSlip < 0.01, `feet stay planted through aim and throw (max slip ${(maxSlip * 100).toFixed(2)} cm)`);
  pose.dispose();
});

test('throw: release-frame hand position is where the ball is drawn (local, remote and re-animated bodies)', () => {
  // the release phase lands exactly on the caller's releaseAt, for the local player and for a remote packet
  assert.equal(throwPhase(0.26, 0.72, 0.26), THROW_RELEASE_K);
  assert.equal(throwPhase(0.02, 0.55, 0.02), THROW_RELEASE_K);
  assert.ok(throwPhase(0.13, 0.72, 0.26) < THROW_RELEASE_K);

  for (const [duration, releaseAt] of [[SNOW_CLIENT_CONSTS.throwClipDurationS, SNOW_CLIENT_CONSTS.throwReleaseAtS], [0.55, 0.02]]) {
    const R = makePoseRig();
    const pose = createSnowPoseController({ THREE });
    let origin = null;
    pose.startThrow(R.root, {
      charge: 0.5, duration, releaseAt,
      onRelease: () => { origin = pose.getHandWorldPosition(R.root, 'right', new THREE.Vector3()); },
    });
    let frameOfRelease = null;
    // simulated-player frame order: pose update first, then the body's animation, then the draw (computeHeldBall)
    let after = null;
    for (let i = 0; i < 60 && !origin; i++) {
      pose.update(0.01);
      R.reset();
      pose.computeHeldBall(R.root, { out: new THREE.Vector3() });
      if (origin) { frameOfRelease = i; after = pose.getHandWorldPosition(R.root, 'right', new THREE.Vector3()); }
    }
    assert.ok(origin, 'released');
    // onRelease read a hand posed once on top of the animation, and the drawn hand in that frame is the same
    assert.ok(after.distanceTo(origin) < 1e-6, `drawn hand on the release frame equals the release origin (releaseAt ${releaseAt}, ${(after.distanceTo(origin) * 100).toFixed(3)} cm)`);
    assert.ok(frameOfRelease != null);
    pose.dispose();
  }

  // the flying ball's first drawn frame is at its origin (the hand), not one step ahead of it
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  const vfx = createSnowVFX({ THREE, scene, camera, quality: 'low' });
  const proj = [{ ox: 1, oy: 1.6, oz: 2, x: 1.3, y: 1.7, z: 1.6, vx: 6, vy: 2, vz: -8, age: 0.05, scale: 1 }];
  vfx.update(0.05, proj, 0, []);
  const balls = scene.getObjectByName('snow:balls');
  const m = new THREE.Matrix4();
  balls.getMatrixAt(0, m);
  const p = new THREE.Vector3().setFromMatrixPosition(m);
  assert.ok(p.distanceTo(new THREE.Vector3(1, 1.6, 2)) < 1e-6, 'first frame drawn at the hand');
  vfx.update(0.05, proj, 0, []);
  balls.getMatrixAt(0, m);
  assert.ok(new THREE.Vector3().setFromMatrixPosition(m).distanceTo(new THREE.Vector3(1.3, 1.7, 1.6)) < 1e-6, 'then where it flies');
  vfx.dispose();
});

test('aim: throwing arm raised and drawn back with the ball in the right hand, body side-on', () => {
  const R = makePoseRig();
  const pose = createSnowPoseController({ THREE });
  for (let i = 0; i < 8; i++) { R.reset(); pose.applyAimPose(R.root, 0.6, 1); pose.update(0.05); }
  R.reset(); pose.applyAimPose(R.root, 0.6, 1);
  const hand = R.local(pose.getHandWorldPosition(R.root, 'right', new THREE.Vector3()));
  const sh = R.local(R.get('Bip01_R_UpperArm').getWorldPosition(new THREE.Vector3()));
  assert.ok(hand.y > sh.y + 0.1, `hand raised above the shoulder (${hand.y.toFixed(2)} vs ${sh.y.toFixed(2)})`);
  assert.ok(hand.z > sh.z + 0.1, 'hand drawn back behind the shoulder');
  const lsh = R.local(R.get('Bip01_L_UpperArm').getWorldPosition(new THREE.Vector3()));
  assert.ok(lsh.z < sh.z - 0.15, 'shoulders side-on: left shoulder toward the target, right shoulder back');
  const held = pose.computeHeldBall(R.root, { aiming: true, carry: 2, out: new THREE.Vector3() });
  assert.ok(held && held.scale === 1 && R.local(held.pos).distanceTo(hand) < 1e-6, 'ball in the right hand at full size');
  pose.dispose();
});
test('aim ring: two-tone, never buried (depth test off), and under the locked target when one is given', () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 3, 10);
  const vfx = createSnowVFX({ THREE, scene, camera, quality: 'low', heightAt: () => 2 });
  vfx.updateAimArc({ points: [[0, 1.6, 0], [0, 1.8, -2]], landing: [0, 0.5, -6] }, false);
  const mark = scene.getObjectByName('snow:aim-mark');
  assert.ok(mark.visible && mark.material.depthTest === false && mark.material.vertexColors === true);
  const col = mark.geometry.getAttribute('color');
  let dark = 0, light = 0;
  for (let i = 0; i < col.count; i++) { if (col.getX(i) < 0.2) dark++; else if (col.getX(i) > 0.9) light++; }
  assert.ok(dark > 0 && light > 0, 'dark outline and bright ring');
  assert.ok(Math.abs(mark.position.y - 0.55) < 1e-6, 'on the predicted landing point');
  vfx.updateAimArc({ points: [[0, 1.6, 0]], landing: [0, 0.5, -6] }, true, { x: 3, y: 3.2, z: -4 });
  assert.ok(mark.position.distanceTo(new THREE.Vector3(3, 2.05, -4)) < 1e-6, 'under the locked target');
  vfx.updateAimArc(null);
  assert.equal(mark.visible, false);
  vfx.dispose();
});

// Round 1 review: the pose is applied exactly once per frame whatever the call order, and remote throws start at the
// release. The rig's bone quaternions are slightly off unit length, as an animation mixer leaves them.
function offUnit(R, seed = 1) {
  let k = seed;
  R.root.traverse((b) => {
    if (!b.isBone) return;
    k = (k * 9301 + 49297) % 233280;
    const e = new THREE.Euler(0.05 * Math.sin(k), 0.04 * Math.cos(k), 0.03 * Math.sin(k * 0.7));
    const s = 1 - 2e-5 * (1 + (k % 4)); // |q| a little under 1 (lengthSq 0.99984 .. 0.99996), as a mixer blend leaves it
    const q = new THREE.Quaternion().setFromEuler(e);
    b.quaternion.set(q.x * s, q.y * s, q.z * s, q.w * s);
  });
  R.root.updateMatrixWorld(true);
}
function makeAnimatedRig(seed) {
  const R = makePoseRig();
  // exported rigs carry slightly non-uniform bone scales: world rotations decompose to quaternions off unit length
  R.get('Bip01_Spine1').scale.set(1.0, 1.03, 0.97);
  R.get('Bip01_Spine2').scale.set(0.98, 1.0, 1.02);
  R.get('Bip01_R_UpperArm').scale.set(1.01, 0.99, 1.0);
  const baseReset = R.reset;
  // "mixer": every frame writes the same (off-unit) animated pose, like a held idle frame
  R.mix = () => { baseReset(); offUnit(R, seed); };
  return R;
}
function sample(R) {
  return {
    pelvis: R.get('Bip01_Pelvis').getWorldPosition(new THREE.Vector3()),
    hand: R.get('Bip01_R_Hand').getWorldPosition(new THREE.Vector3()),
    // local rotations of the bones the pose bends (world quaternions of a sheared matrix do not decompose cleanly)
    spine: [...R.get('Bip01_Spine1').quaternion.toArray(), ...R.get('Bip01_Spine2').quaternion.toArray(), ...R.get('Bip01_Pelvis').quaternion.toArray()],
  };
}

test('local frame order (animation, update, draw): computeHeldBall never poses a second time (throw and scoop)', () => {
  for (const kind of ['throw', 'scoop']) {
    // A: the game's order with the draw; B: the same without the draw. They must match on every frame.
    const A = makeAnimatedRig(7), B = makeAnimatedRig(7);
    const pa = createSnowPoseController({ THREE }), pb = createSnowPoseController({ THREE });
    let originA = null;
    const start = (pose, R, onRelease) => (kind === 'throw'
      ? pose.startThrow(R.root, { charge: 0.5, duration: SNOW_CLIENT_CONSTS.throwClipDurationS, releaseAt: SNOW_CLIENT_CONSTS.throwReleaseAtS, onRelease })
      : pose.startScoop(R.root, { duration: 1.5 }));
    A.mix(); B.mix();
    start(pa, A, () => { originA = pa.getHandWorldPosition(A.root, 'right', new THREE.Vector3()); });
    start(pb, B, () => {});
    const dt = kind === 'throw' ? 0.02 : 0.05;
    let prev = null, released = false;
    for (let f = 0; f < 36 && pa.getActiveClip(A.root); f++) {
      A.mix(); B.mix();
      pa.update(dt); pb.update(dt);
      const held = pa.computeHeldBall(A.root, { out: new THREE.Vector3() });
      pa.computeHeldBall(A.root, { out: new THREE.Vector3() }); // a second draw call in the same frame changes nothing
      const sa = sample(A), sb = sample(B);
      assert.ok(sa.pelvis.distanceTo(sb.pelvis) < 1e-9, `${kind} f${f}: pelvis posed once (${(sa.pelvis.distanceTo(sb.pelvis) * 100).toFixed(3)} cm)`);
      assert.ok(sa.hand.distanceTo(sb.hand) < 1e-9, `${kind} f${f}: hand posed once`);
      assert.ok(sa.spine.every((v, n) => v === sb.spine[n]), `${kind} f${f}: spine bones posed once`);
      if (prev) {
        // no frame-to-frame jump beyond the clip's own motion
        assert.ok(sa.pelvis.distanceTo(prev.pelvis) < (kind === 'throw' ? 0.05 : 0.16), `${kind} f${f}: pelvis does not jump (crouch blend-in moves it up to ~13 cm per 0.05 s)`);
      }
      if (kind === 'throw' && originA && !released) {
        released = true;
        const hand = pa.getHandWorldPosition(A.root, 'right', new THREE.Vector3());
        assert.equal(held, null, 'ball is flying on the release frame');
        assert.ok(hand.distanceTo(originA) < 1e-9, `release-frame hand equals the ball origin (${(hand.distanceTo(originA) * 100).toFixed(4)} cm)`);
      }
      prev = sa;
    }
    if (kind === 'throw') assert.ok(released, 'released');
    pa.dispose(); pb.dispose();
  }
});

test('simulated-player frame order (update, animation, draw): release hand posed once; no idle-arm frame from aim to throw', () => {
  const A = makeAnimatedRig(3), B = makeAnimatedRig(3);
  const pa = createSnowPoseController({ THREE }), pb = createSnowPoseController({ THREE });
  // aiming for a few frames (bots: animation, then aim pose, then draw)
  for (let i = 0; i < 6; i++) {
    pa.update(0.02); A.mix(); pa.applyAimPose(A.root, 0.5, 1); pa.computeHeldBall(A.root, { aiming: true, carry: 2 });
  }
  const aimHand = pa.getHandWorldPosition(A.root, 'right', new THREE.Vector3());
  // the frame the bot throws: update, the state machine starts the throw, animation, draw
  let origin = null;
  pa.update(0.02);
  pa.startThrow(A.root, { charge: 0.5, duration: SNOW_CLIENT_CONSTS.throwClipDurationS, releaseAt: SNOW_CLIENT_CONSTS.throwReleaseAtS, onRelease: () => { origin = pa.getHandWorldPosition(A.root, 'right', new THREE.Vector3()); } });
  A.mix();
  const first = pa.computeHeldBall(A.root, { out: new THREE.Vector3() });
  assert.ok(first && first.pos.distanceTo(aimHand) < 0.15, `first throw frame keeps the ball up at the aim hand (${(first.pos.distanceTo(aimHand) * 100).toFixed(1)} cm), not at the idle hand`);
  // reference: same clip in the local order (animation, update) on an identical rig, stepped alongside
  let originB = null;
  B.mix();
  pb.startThrow(B.root, { charge: 0.5, duration: SNOW_CLIENT_CONSTS.throwClipDurationS, releaseAt: SNOW_CLIENT_CONSTS.throwReleaseAtS, onRelease: () => { originB = pb.getHandWorldPosition(B.root, 'right', new THREE.Vector3()); } });
  let drawn = null;
  for (let f = 0; f < 40 && !drawn; f++) {
    B.mix(); pb.update(1 / 60);
    pa.update(1 / 60);
    if (origin && !drawn) {
      A.mix();
      pa.computeHeldBall(A.root, { out: new THREE.Vector3() });
      drawn = pa.getHandWorldPosition(A.root, 'right', new THREE.Vector3());
      break;
    }
    A.mix();
    pa.computeHeldBall(A.root, { out: new THREE.Vector3() });
  }
  assert.ok(origin && drawn, 'released');
  assert.ok(drawn.distanceTo(origin) < 1e-9, `onRelease read the hand posed once (${(drawn.distanceTo(origin) * 100).toFixed(4)} cm from the drawn hand)`);
  assert.ok(originB, 'the local-order reference released on the same frame');
  assert.ok(origin.distanceTo(originB) < 1e-9, `release hand equals the local order's (${(origin.distanceTo(originB) * 100).toFixed(4)} cm apart)`);
  pa.dispose(); pb.dispose();
});

test('remote throw (no onRelease, releaseAt 0.02) shows the release pose on its first frame at 60 Hz and 120 Hz', () => {
  // the release-pose hand, from a clip released through its callback with a tiny step
  const Ref = makeAnimatedRig(5);
  const pr = createSnowPoseController({ THREE });
  let relHand = null;
  Ref.mix();
  pr.startThrow(Ref.root, { charge: 0.5, duration: 0.55, releaseAt: 0.02, onRelease: () => { relHand = pr.getHandWorldPosition(Ref.root, 'right', new THREE.Vector3()); } });
  for (let i = 0; i < 100 && !relHand; i++) { Ref.mix(); pr.update(0.001); }
  assert.ok(relHand);
  for (const dt of [1 / 60, 1 / 120]) {
    const R = makeAnimatedRig(5);
    const pose = createSnowPoseController({ THREE });
    R.mix();
    pose.startThrow(R.root, { charge: 0.5, duration: 0.55, releaseAt: 0.02 });
    R.mix();
    pose.update(dt);
    const held = pose.computeHeldBall(R.root, { out: new THREE.Vector3() });
    assert.equal(held, null, 'no ball in the remote hand: it is already flying');
    const hand = pose.getHandWorldPosition(R.root, 'right', new THREE.Vector3());
    assert.ok(hand.distanceTo(relHand) < 0.05, `frame 1 at ${Math.round(1 / dt)} Hz: hand ${(hand.distanceTo(relHand) * 100).toFixed(1)} cm from the release pose`);
    pose.dispose();
  }
  pr.dispose();
});
// ==== end fix/snow-pose block ====

// ==== owner snow perk (docs/designs/owner-snow-perk.md section 5): the server's `inf` on snow_cfg / snow_carry ====

// The few DOM pieces src/snow/ui.js uses, enough to read what it renders.
class PerkFakeEl {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.className = '';
    this.children = [];
    this.attrs = new Map();
    this.hidden = false;
    this.style = {};
    this._sub = new Map();
    const self = this;
    this.classList = {
      _set() { return new Set(self.className.split(/\s+/).filter(Boolean)); },
      _put(s) { self.className = [...s].join(' '); },
      add(...c) { const s = this._set(); for (const x of c) s.add(x); this._put(s); },
      remove(...c) { const s = this._set(); for (const x of c) s.delete(x); this._put(s); },
      contains(c) { return this._set().has(c); },
      toggle(c, on) { const s = this._set(); const want = on === undefined ? !s.has(c) : !!on; if (want) s.add(c); else s.delete(c); this._put(s); return want; },
    };
  }
  // like the DOM: setting the text drops the children (ui.js clears the tally card's rows this way)
  set textContent(v) { this._text = String(v ?? ''); this.children = []; }
  get textContent() { return this._text ?? ''; }
  set innerHTML(v) { this._html = String(v); }
  get innerHTML() { return this._html || ''; }
  setAttribute(k, v) { this.attrs.set(k, String(v)); }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  append(...kids) { for (const k of kids) { if (k && typeof k === 'object') { k.parentNode = this; this.children.push(k); } } }
  remove() { const p = this.parentNode; if (p) p.children = p.children.filter((k) => k !== this); }
  addEventListener() {}
  removeEventListener() {}
  blur() {}
  setPointerCapture() {}
  querySelector(sel) {
    // the SVG ring circles ui.js animates (inside innerHTML): a stand-in with a style
    if (/circle$/.test(sel)) { if (!this._sub.has(sel)) this._sub.set(sel, { style: {} }); return this._sub.get(sel); }
    return this.find((e) => sel.startsWith('.') && e.classList.contains(sel.slice(1)));
  }
  find(pred) {
    for (const k of this.children) { if (pred(k)) return k; const d = k.find?.(pred); if (d) return d; }
    return null;
  }
}

function perkHarness() {
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevWS = globalThis.WebSocket;
  const sentFrames = [];
  const netListeners = new Map();
  const winListeners = new Map();
  const makeTarget = (map) => ({
    addEventListener(ev, fn) { if (!map.has(ev)) map.set(ev, new Set()); map.get(ev).add(fn); },
    removeEventListener(ev, fn) { map.get(ev)?.delete(fn); },
    dispatch(ev, payload) { for (const fn of [...(map.get(ev) || [])]) fn(payload); },
  });
  const winTarget = makeTarget(winListeners);
  globalThis.window = { addEventListener: winTarget.addEventListener, removeEventListener: winTarget.removeEventListener };
  globalThis.document = { activeElement: null, querySelector: () => null, createElement: (tag) => new PerkFakeEl(tag) };
  const wsUrl = `ws://test-snow-perk-${Math.random().toString(36).slice(2)}.local/ws`;
  class FakeWS {
    constructor(url) { this.url = url; this.readyState = 1; this.bufferedAmount = 0; }
    addEventListener() {}
    send(str) { sentFrames.push(JSON.parse(str)); }
  }
  globalThis.WebSocket = FakeWS;
  installSnowSocketHook();
  new globalThis.WebSocket(wsUrl);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 500);
  camera.position.set(136, 20, 488);
  camera.lookAt(135.5, 18.5, 486);
  camera.updateMatrixWorld(true);
  const avatarGroup = new THREE.Group();
  scene.add(avatarGroup);
  const emitNet = (ev, payload) => { for (const fn of [...(netListeners.get(ev) || [])]) fn(payload); };
  const pile = SNOW_PILES.find((p) => p.id === 'quad-north-lawn');
  const fakeEngine = {
    playing: true,
    params: new URLSearchParams('snowmonth=12'),
    scene,
    camera,
    renderer: { domElement: makeTarget(new Map()) },
    events: new EventTarget(),
    player: { x: pile.x + 0.6, y: 18, z: pile.z, heading: Math.PI, speed: 0, mode: 'walk' }, // beside a full pile
    avatar: { object: avatarGroup },
    adventurer: () => false,
    atmosphere: { getState: () => ({ weather: { code: 0 } }) },
    _netUrl: wsUrl,
    net: {
      selfId: 10,
      state: 'online',
      players: new Map(),
      on(ev, fn) {
        if (!netListeners.has(ev)) netListeners.set(ev, new Set());
        netListeners.get(ev).add(fn);
        return () => netListeners.get(ev)?.delete(fn);
      },
    },
    ctx: {
      THREE,
      scene,
      quality: 'low',
      heightAt: () => 18,
      normalAt: () => new THREE.Vector3(0, 1, 0),
      renoNow: () => new Date('2026-12-03T18:00:00Z'),
      events: new EventTarget(),
    },
  };
  const sys = createSnowSystem(fakeEngine, {});
  const hud = new PerkFakeEl('div');
  sys.api.mountUI(hud, null, null);
  const q = (cls) => hud.find((e) => e.classList.contains(cls));
  const hudView = () => {
    const row = q('snow-carry-row');
    const cardRow = q('snow-tally-card').find((e) => e.classList.contains('snow-card-row') && e.children[0]?.textContent === 'Carrying');
    return {
      num: q('snow-carry-num').textContent,
      infinite: row.classList.contains('is-infinite'),
      aria: row.getAttribute('aria-label'),
      filled: row.children.filter((e) => e.classList.contains('snow-carry-ball') && e.classList.contains('is-filled')).length,
      card: cardRow?.children[1]?.textContent ?? null,
      throwEmpty: q('snow-throw-btn').classList.contains('is-empty'),
      scoopHidden: q('snow-scoop-btn').hidden,
      hintHidden: q('snow-pile-hint').hidden,
      hint: q('snow-pile-hint').textContent,
    };
  };
  const optIn = () => {
    const optReq = sentFrames.filter((f) => f.t === 'snow_opt').pop();
    assert.ok(optReq, 'client sends snow_opt');
    emitNet('message', { t: 'snow_opt', id: 10, on: true, seq: optReq.seq });
    sys.update(0.05);
  };
  // the client's own throw cooldown runs on performance.now(): each throw happens a second after the last one
  let perfShift = 0;
  const throwOnce = () => {
    const origPerfNow = performance.now;
    const base = origPerfNow.call(performance);
    perfShift += 1000;
    const shift = perfShift;
    Object.defineProperty(performance, 'now', { value: () => base + shift, configurable: true });
    try {
      winTarget.dispatch('keydown', { code: 'KeyF', repeat: false, preventDefault() {} });
      for (let i = 0; i < 4; i++) sys.update(0.05);
      winTarget.dispatch('keyup', { code: 'KeyF', preventDefault() {} });
      for (let i = 0; i < 20; i++) sys.update(0.05);
    } finally {
      Object.defineProperty(performance, 'now', { value: origPerfNow, configurable: true });
    }
  };
  const thrown = () => sentFrames.filter((f) => f.t === 'snow_throw').length;
  return {
    sys, emitNet, hudView, optIn, throwOnce, thrown, sentFrames, winTarget,
    restore() {
      try { sys.dispose(); } catch { /* ignore */ }
      globalThis.window = prevWin;
      globalThis.document = prevDoc;
      globalThis.WebSocket = prevWS;
    },
  };
}

test('owner snow perk: snow_cfg inf:true shows a full, unlimited carry (∞) and hides Scoop and the pile hint', () => {
  const h = perkHarness();
  try {
    h.emitNet('message', { t: 'snow_cfg', on: true, opt: false, carry: 5, maxCarry: 5, piles: [], inf: true });
    h.optIn();
    assert.equal(h.sys.api.infiniteSnow, true);
    assert.equal(h.sys.api.carryCount, 5);
    assert.equal(h.sys.api.getState().infinite, true);
    assert.ok(h.sys.api.getState().nearPile, 'standing beside a full pile');
    assert.deepEqual(h.hudView(), {
      num: '∞', infinite: true, aria: 'Snowballs carried: unlimited', filled: 5, card: '∞',
      throwEmpty: false, scoopHidden: true, hintHidden: true, hint: '',
    });
    // holding Ctrl at the pile never starts a scoop
    h.winTarget.dispatch('keydown', { code: 'KeyX', repeat: false, preventDefault() {} });
    h.sys.update(0.05);
    assert.equal(h.sys.api.getState().gathering, false, 'nothing to scoop with the perk');
    h.winTarget.dispatch('keyup', { code: 'KeyX', preventDefault() {} });
    assert.equal(h.sentFrames.filter((f) => f.t === 'snow_gather').length, 0, 'no gather frame sent');

    // many throws: the carry never leaves 5 and the HUD never shows 4/5
    for (let k = 1; k <= 6; k++) {
      h.throwOnce();
      assert.equal(h.thrown(), k, `throw ${k} went out`);
      assert.equal(h.sys.api.carryCount, 5, `carry stays full after throw ${k}`);
      assert.equal(h.hudView().num, '∞');
      h.emitNet('message', { t: 'snow_carry', n: 5, inf: true }); // the server's answer
      assert.equal(h.sys.api.carryCount, 5);
    }
    // opt out: server zeroes carry with inf:true and HUD hides; opt back in: refills to 5 with ∞
    h.sys.api.setOptIn(false);
    const outFrame = h.sentFrames.filter((f) => f.t === 'snow_opt' && f.on === false).at(-1);
    h.emitNet('message', { t: 'snow_opt', id: 10, on: false, seq: outFrame.seq });
    h.emitNet('message', { t: 'snow_carry', n: 0, inf: true });
    assert.equal(h.sys.api.optIn, false);
    assert.equal(h.sys.api.carryCount, 0, 'opted out carry stays 0');
    assert.equal(h.sys.api.infiniteSnow, true);
    h.sys.api.setOptIn(true);
    const inFrame = h.sentFrames.filter((f) => f.t === 'snow_opt' && f.on === true).at(-1);
    h.emitNet('message', { t: 'snow_opt', id: 10, on: true, seq: inFrame.seq });
    h.emitNet('message', { t: 'snow_carry', n: 5, inf: true });
    assert.equal(h.sys.api.optIn, true);
    assert.equal(h.sys.api.carryCount, 5);
    assert.equal(h.hudView().num, '∞');

    // a client message cannot turn it on or off: only the server's frames carry it, and there is no setter
    assert.throws(() => { 'use strict'; h.sys.api.infiniteSnow = false; }, TypeError);
    assert.equal(h.sys.api.infiniteSnow, true);
    for (const f of h.sentFrames) assert.equal('inf' in f, false, `no inf key on a sent ${f.t} frame`);
  } finally { h.restore(); }
});

test('owner snow perk: a live revoke (snow_carry inf:false) and going offline turn the HUD back to a finite count', () => {
  const h = perkHarness();
  try {
    h.emitNet('message', { t: 'snow_cfg', on: true, opt: false, carry: 5, maxCarry: 5, piles: [], inf: true });
    h.optIn();
    assert.equal(h.hudView().num, '∞');
    // revoked while signed in: the server keeps the carry it had (5) and says inf:false
    h.emitNet('message', { t: 'snow_carry', n: 5, inf: false });
    assert.equal(h.sys.api.infiniteSnow, false);
    let v = h.hudView();
    assert.deepEqual([v.num, v.infinite, v.aria, v.filled, v.card], ['5/5', false, 'Snowballs carried: 5 of 5', 5, '5 / 5']);
    assert.equal(v.hintHidden, false, 'the pile hint is back');
    assert.equal(v.hint, 'Carrying max (5/5)');
    h.throwOnce();
    assert.equal(h.sys.api.carryCount, 4, 'the next throw spends one');
    assert.equal(h.hudView().num, '4/5');

    // granted again, then the connection drops: offline ends it at once
    h.emitNet('message', { t: 'snow_carry', n: 5, inf: true });
    assert.equal(h.sys.api.infiniteSnow, true);
    assert.equal(h.hudView().num, '∞');
    h.emitNet('state', 'offline');
    assert.equal(h.sys.api.infiniteSnow, false);
    v = h.hudView();
    assert.deepEqual([v.num, v.infinite, v.filled], ['5/5', false, 5]);
    // a snow_carry without inf (an older server, or a gather answer) changes nothing about the perk
    h.emitNet('state', 'online');
    h.emitNet('message', { t: 'snow_cfg', on: true, opt: false, carry: 0, maxCarry: 5, piles: [] });
    assert.equal(h.sys.api.infiniteSnow, false);
    h.emitNet('message', { t: 'snow_carry', n: 2 });
    assert.equal(h.sys.api.infiniteSnow, false);
    assert.equal(h.sys.api.carryCount, 2);
  } finally { h.restore(); }
});

test('owner snow perk: a player without the perk is unchanged (0/5, Scoop at a pile, throws spend)', () => {
  const h = perkHarness();
  try {
    h.emitNet('message', { t: 'snow_cfg', on: true, opt: false, carry: 0, maxCarry: 5, piles: [] });
    h.optIn();
    assert.equal(h.sys.api.infiniteSnow, false);
    assert.equal(h.sys.api.getState().infinite, false);
    let v = h.hudView();
    assert.deepEqual([v.num, v.infinite, v.aria, v.filled, v.card, v.throwEmpty, v.scoopHidden, v.hintHidden],
      ['0/5', false, 'Snowballs carried: 0 of 5', 0, '0 / 5', true, false, false]);
    h.emitNet('message', { t: 'snow_carry', n: 2 });
    h.throwOnce();
    assert.equal(h.sys.api.carryCount, 1);
    v = h.hudView();
    assert.deepEqual([v.num, v.filled], ['1/5', 1]);
  } finally { h.restore(); }
});
