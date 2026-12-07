// The duel on the client (fix job, part A): the session's start count and real-time clock, a duel the server runs
// (its frames are the only score and the only end), the start snowballs of a duel with a campus character, the one
// name a campus character goes by in both the MMO shell and the snow code, and the words of the empty-hands hint.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { SNOW_CLIENT_CONSTS, createDuelSession, directionWords, emptyHandsHint } from './state.js';
import { installSnowSocketHook } from './net.js';
import { createSnowSystem } from './system.js';

test('duel session: nothing scores and the clock does not run during the start count; then first to N or time', () => {
  const evs = [];
  const d = createDuelSession({ opponentId: 'npc:Clara', firstTo: 2, seconds: 60, countdownSeconds: 3 });
  d.handle.on('go', () => evs.push('go'));
  d.handle.on('hit', (e) => evs.push(['hit', e.by, e.score.self, e.score.opponent]));
  d.handle.on('win', (e) => evs.push(['win', e.reason]));
  assert.equal(d.handle.countdown, 3);
  assert.equal(d.recordHit('self'), false, 'a hit before go does not score');
  d.update(1); assert.equal(d.handle.countdown, 2); assert.equal(d.handle.remainingSeconds, 60);
  d.update(2.5); // 2 s of count, 0.5 s of the duel
  assert.equal(d.handle.countdown, 0); assert.equal(d.handle.remainingSeconds, 59.5);
  d.recordHit('self'); d.recordHit('self');
  assert.deepEqual(evs, ['go', ['hit', 'self', 1, 0], ['hit', 'self', 2, 0], ['win', 'score']]);
  assert.equal(d.handle.active, false);
  assert.deepEqual(d.handle.result.event, 'win');
  assert.equal(SNOW_CLIENT_CONSTS.duelDefaultSeconds, 60);
  assert.equal(SNOW_CLIENT_CONSTS.duelCountdownS, 3);
});

test('a duel the server runs: local hits never score, the clock never ends it, only the server\'s frames do', () => {
  const d = createDuelSession({ opponentId: 'player:7', firstTo: 3, seconds: 60, countdownSeconds: 0, external: true });
  const evs = [];
  for (const ev of ['hit', 'win', 'lose', 'abort']) d.handle.on(ev, (e) => evs.push([ev, e.by || e.reason, e.score.self, e.score.opponent]));
  assert.equal(d.recordHit('self'), false);
  d.update(500); // far past its length: still running, the server calls time
  assert.equal(d.handle.active, true); assert.equal(d.handle.remainingSeconds, 0);
  d.setScore(1, 0, 41.5);
  assert.equal(d.handle.remainingSeconds, 41.5, 'the server\'s clock replaces the local one');
  d.setScore(1, 2, 30);
  d.setScore(1, 2, 29); // the same score again: no hit event
  assert.deepEqual(evs, [['hit', 'self', 1, 0], ['hit', 'opponent', 1, 2]]);
  assert.equal(d.end('lose', 'score', 1, 3), true);
  assert.deepEqual(evs.at(-1), ['lose', 'score', 1, 3]);
  assert.equal(d.end('win', 'score', 9, 9), false, 'it ends once');
  // every server result maps to one terminal event
  const map = [['win', 'time', 'win', 'time'], ['lose', 'time', 'lose', 'time'], ['tie', 'time', 'abort', 'tie'], ['left', 'left', 'abort', 'left'], ['left', 'quit', 'abort', 'left'], ['quit', 'quit', 'abort', 'aborted'], ['ended', 'off', 'abort', 'ended']];
  for (const [result, reason, ev, why] of map) {
    const s = createDuelSession({ opponentId: 'player:7', external: true });
    let got = null;
    s.handle.on(ev, (e) => { got = e.reason; });
    s.end(result, reason, 0, 0);
    assert.equal(got, why, result + '/' + reason);
    assert.equal(s.handle.active, false);
  }
});

test('where the snow is, in words', () => {
  // looking down -z: +x is to the right
  assert.equal(directionWords(0, -10, 0, -1), 'ahead');
  assert.equal(directionWords(10, 0, 0, -1), 'to your right');
  assert.equal(directionWords(-10, 0, 0, -1), 'to your left');
  assert.equal(directionWords(0, 10, 0, -1), 'behind you');
  assert.equal(directionWords(6, -6, 0, -1), 'ahead to the right');
  assert.equal(directionWords(-6, 6, 0, -1), 'behind you to the left');
  // looking along +x: +z is to the right
  assert.equal(directionWords(0, 10, 1, 0), 'to your right');
  assert.equal(directionWords(0, 0, 1, 0), 'right here');
  assert.equal(emptyHandsHint({ near: { dist: 11.6 }, dx: 10, dz: 0, fx: 0, fz: -1 }), 'No snowballs. Snow is 12 m to your right: walk onto it and hold Ctrl');
  assert.equal(emptyHandsHint({ near: { dist: 4 }, dx: 0, dz: -4, fx: 0, fz: -1, mobile: true }), 'No snowballs. Snow is 4 m ahead: walk onto it and hold Scoop');
  assert.match(emptyHandsHint({ near: { dist: 1 }, inReach: true }), /hold Ctrl here/);
  assert.match(emptyHandsHint({ near: null }), /no snow close by/);
});

// ---- the whole system against a scripted server ----
function harness({ online = true } = {}) {
  const prev = { window: globalThis.window, document: globalThis.document, WebSocket: globalThis.WebSocket };
  const sent = [];
  const netListeners = new Map();
  const winListeners = new Map();
  const target = (map) => ({
    addEventListener(ev, fn) { if (!map.has(ev)) map.set(ev, new Set()); map.get(ev).add(fn); },
    removeEventListener(ev, fn) { map.get(ev)?.delete(fn); },
    dispatch(ev, payload) { for (const fn of [...(map.get(ev) || [])]) fn(payload); },
  });
  const win = target(winListeners);
  globalThis.window = { addEventListener: win.addEventListener, removeEventListener: win.removeEventListener };
  globalThis.document = { activeElement: null, querySelector: () => null };
  const wsUrl = 'ws://test-snow-duel-' + Math.random().toString(36).slice(2) + '.local/ws';
  class FakeWS { constructor(url) { this.url = url; this.readyState = 1; this.bufferedAmount = 0; } addEventListener() {} send(str) { sent.push(JSON.parse(str)); } }
  globalThis.WebSocket = FakeWS;
  installSnowSocketHook();
  const ws = new globalThis.WebSocket(wsUrl);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 500);
  camera.position.set(140, 20, 500); camera.lookAt(140, 19, 520); camera.updateMatrixWorld(true);
  const avatar = new THREE.Group(); scene.add(avatar);
  const emit = (ev, payload) => { for (const fn of [...(netListeners.get(ev) || [])]) fn(payload); };
  const driven = [];
  const engine = {
    playing: true, params: new URLSearchParams('snowmonth=12'), scene, camera,
    renderer: { domElement: target(new Map()) }, events: new EventTarget(),
    player: { x: 140, y: 18, z: 507, heading: -Math.PI / 2, speed: 0, mode: 'walk' },
    avatar: { object: avatar }, adventurer: () => false,
    atmosphere: { getState: () => ({ weather: { code: 0 } }) },
    _netUrl: wsUrl,
    net: online ? { selfId: 10, state: 'online', players: new Map([[7, { id: 7, name: 'Wren', hasPos: true, x: 150, y: 18, z: 507, heading: 0 }]]), on(ev, fn) { if (!netListeners.has(ev)) netListeners.set(ev, new Set()); netListeners.get(ev).add(fn); return () => netListeners.get(ev)?.delete(fn); } } : null,
    npcs: { driveTalkable: (name, m) => { driven.push([name, m]); return true; } },
    ctx: { THREE, scene, quality: 'low', heightAt: () => 18, normalAt: () => new THREE.Vector3(0, 1, 0), renoNow: () => new Date('2026-12-03T18:00:00Z'), events: new EventTarget() },
  };
  const sys = createSnowSystem(engine, {});
  if (online) {
    emit('message', { t: 'snow_cfg', on: true, opt: false, carry: 0, maxCarry: 5, piles: [] });
    const opt = sent.find((f) => f.t === 'snow_opt');
    emit('message', { t: 'snow_opt', id: 10, on: true, seq: opt.seq });
    sent.length = 0;
  }
  return {
    sys, S: sys.api, engine, scene, sent, emit, driven, ws,
    server: (m) => emit('message', m),
    run(seconds, dt = 0.05) { for (let t = 0; t < seconds - 1e-9; t += dt) sys.update(dt); },
    restore() { sys.dispose(); globalThis.window = prev.window; globalThis.document = prev.document; globalThis.WebSocket = prev.WebSocket; },
  };
}

test('a duel with a presence player begins, scores and ends only on the server\'s frames', () => {
  const h = harness();
  try {
    const duelEvents = [];
    h.S.on('duel', (d) => duelEvents.push(d.state));
    // asking for it starts nothing here: this side only tells the server it is ready
    assert.equal(h.S.startDuel({ opponentId: 'player:7' }), null);
    assert.deepEqual(h.sent, [{ t: 'snow_duel', opp: 7 }]);
    assert.equal(h.S.activeDuel, null);
    // the server starts it (after an accepted invite)
    h.server({ t: 'snow_carry', n: 3 });
    h.server({ t: 'snow_duel', ev: 'start', opp: 7, me: 0, them: 0, firstTo: 3, ms: 60000, go: 3000, n: 3 });
    const duel = h.S.activeDuel;
    assert.ok(duel && duel.external === true);
    assert.equal(duel.opponentId, 'player:7'); assert.equal(duel.opponentName, 'Wren');
    assert.equal(duel.firstTo, 3); assert.equal(duel.seconds, 60); assert.equal(duel.countdown, 3);
    assert.equal(h.S.carryCount, 3);
    assert.deepEqual(duelEvents, ['start']);
    assert.equal(h.S.startDuel({ opponentId: 'player:7' }), duel, 'asking again returns the running duel');
    assert.equal(h.S.canDuel('player:9'), false, 'one duel at a time');
    // the start count runs down, then the clock
    h.run(4);
    assert.equal(duel.countdown, 0);
    assert.ok(Math.abs(duel.remainingSeconds - 59) < 0.2, 'clock ' + duel.remainingSeconds);
    // a hit relayed by the server shows, but only the duel's own frame scores
    h.server({ t: 'snow_hit', from: 10, tid: 7, s: 1, p: [150, 19, 507] });
    assert.deepEqual(duel.score, { self: 0, opponent: 0 });
    const hits = [];
    duel.on('hit', (e) => hits.push([e.by, e.score.self, e.score.opponent]));
    h.server({ t: 'snow_duel', ev: 'score', opp: 7, me: 1, them: 0, left: 50000 });
    h.server({ t: 'snow_duel', ev: 'score', opp: 7, me: 1, them: 1, left: 44000 });
    assert.deepEqual(hits, [['self', 1, 0], ['opponent', 1, 1]]);
    assert.equal(duel.remainingSeconds, 44);
    // frames about another opponent are not this duel's
    h.server({ t: 'snow_duel', ev: 'end', opp: 8, me: 0, them: 3, result: 'lose', reason: 'score' });
    assert.equal(duel.active, true);
    let lost = null;
    duel.on('lose', (e) => { lost = e; });
    h.sent.length = 0;
    h.server({ t: 'snow_duel', ev: 'end', opp: 7, me: 1, them: 3, result: 'lose', reason: 'score' });
    assert.deepEqual(lost.score, { self: 1, opponent: 3 }); assert.equal(lost.reason, 'score');
    assert.equal(h.S.activeDuel, null);
    assert.deepEqual(duelEvents, ['start', 'lose']);
    assert.deepEqual(h.sent, [], 'an end that came from the server is not answered');
    assert.equal(h.S.canDuel('player:7'), true, 'afterwards a new duel is possible');
  } finally { h.restore(); }
});

test('leaving a server duel tells the server; time running out here does not end it', () => {
  const h = harness();
  try {
    h.server({ t: 'snow_duel', ev: 'start', opp: 7, me: 0, them: 0, firstTo: 3, ms: 20000, go: 0, n: 3 });
    const duel = h.S.activeDuel;
    h.run(25);
    assert.equal(duel.active, true, 'the server calls time, not this client');
    let why = null;
    duel.on('abort', (e) => { why = e.reason; });
    h.sent.length = 0;
    duel.abort();
    assert.equal(why, 'aborted');
    assert.deepEqual(h.sent, [{ t: 'snow_duel', opp: 7, op: 'end' }]);
    // the server's own end frame for it arrives later: nothing is left to end
    h.server({ t: 'snow_duel', ev: 'end', opp: 7, me: 0, them: 0, result: 'quit', reason: 'quit' });
    assert.equal(h.S.activeDuel, null);
    // the other side leaving reads as "left"
    h.server({ t: 'snow_duel', ev: 'start', opp: 7, me: 0, them: 0, firstTo: 3, ms: 60000, go: 3000, n: 3 });
    let left = null;
    h.S.activeDuel.on('abort', (e) => { left = e.reason; });
    h.server({ t: 'snow_duel', ev: 'end', opp: 7, me: 0, them: 0, result: 'left', reason: 'quit' });
    assert.equal(left, 'left');
  } finally { h.restore(); }
});

test('a duel with a campus character while connected: the start snowballs are the server\'s, and she goes by one name', () => {
  const h = harness();
  try {
    // Clara in the scene: the object is named by her internal id, the MMO shell calls her npc:Clara
    const clara = new THREE.Group();
    clara.name = 'npc:talkable:morrill-tour-guide'; clara.userData.npcName = 'Clara'; clara.userData.npcId = 'morrill-tour-guide';
    clara.position.set(140, 18, 517); h.scene.add(clara);
    const duel = h.S.startDuel({ opponentId: 'npc:Clara', firstTo: 3, seconds: 60, opponentName: 'Clara' });
    assert.ok(duel && duel.external === false);
    assert.deepEqual(h.sent, [{ t: 'snow_duel', op: 'solo' }], 'the client asks the server for the start snowballs');
    assert.equal(h.S.carryCount, 0, 'nothing is conjured locally');
    h.server({ t: 'snow_carry', n: 3, duel: true });
    assert.equal(h.S.carryCount, 3);
    assert.equal(h.S.getCarryCount('npc:Clara'), 3, 'her snowballs can be read by her MMO key');
    assert.ok(h.S.soloDuelWait() > 15, 'the next such duel waits for the server\'s cooldown');
    // after the start count she moves and throws: she is steered by her name, and her ball flies
    const throws = [];
    h.S.on('throw', (t) => throws.push(t.fromId));
    h.run(12);
    assert.ok(h.driven.some(([name, m]) => name === 'Clara' && m && m.speed > 0), 'she walks between throws');
    assert.ok(throws.includes('npc:Clara'), 'she throws: ' + JSON.stringify(throws));
    assert.ok(h.S.getCarryCount('npc:Clara') < 3);
    // leaving it: the server is told the solo duel is over and she is let go to walk home
    h.sent.length = 0; h.driven.length = 0;
    duel.abort();
    assert.deepEqual(h.sent, [{ t: 'snow_duel', op: 'end' }]);
    assert.deepEqual(h.driven.at(-1), ['Clara', null]);
    // a second one at once is refused here (the server would refuse the snowballs)
    assert.equal(h.S.startDuel({ opponentId: 'npc:Clara' }), null);
  } finally { h.restore(); }
});

test('the server refusing a campus character duel\'s start ends that duel as "could not start"', () => {
  const h = harness();
  try {
    const duel = h.S.startDuel({ opponentId: 'npc:Clara', opponentName: 'Clara' });
    let why = null;
    duel.on('abort', (e) => { why = e.reason; });
    h.server({ t: 'snow_carry', n: 1, duel: false });
    assert.equal(why, 'no_start');
    assert.equal(h.S.activeDuel, null);
    assert.equal(h.S.carryCount, 1, 'the count stays the server\'s');
  } finally { h.restore(); }
});

test('nobody duels from a bike, a horse or a broom', () => {
  const h = harness();
  try {
    assert.equal(h.S.canDuel('npc:Clara'), true);
    for (const mode of ['bike', 'horse', 'broom']) { h.engine.player.mode = mode; assert.equal(h.S.canDuel('npc:Clara'), false, mode); }
    h.engine.player.mode = 'walk';
    assert.equal(h.S.canDuel('npc:Clara'), true);
  } finally { h.restore(); }
});

test('a hit on a campus character in a duel with her scores (offline: no server at all)', () => {
  const h = harness({ online: false });
  try {
    const clara = new THREE.Group();
    clara.name = 'npc:talkable:morrill-tour-guide'; clara.userData.npcName = 'Clara';
    clara.position.set(140, 18, 517); h.scene.add(clara);
    const duel = h.S.startDuel({ opponentId: 'npc:Clara', firstTo: 1, seconds: 60 });
    assert.ok(duel);
    assert.equal(h.S.carryCount, 3, 'offline the start snowballs are local');
    h.run(3.2); // the start count
    assert.equal(duel.countdown, 0);
    let won = null;
    duel.on('win', (e) => { won = e; });
    // throw straight at her from 10 m
    assert.equal(h.S.throwNow(0.5, null), true);
    for (let i = 0; i < 80 && !won; i++) {
      // keep her where she was hit-tested: the fake scene has no people manager moving the object
      h.sys.update(0.05);
    }
    assert.ok(won, 'the hit on npc:Clara counted for the duel');
    assert.deepEqual(won.score, { self: 1, opponent: 0 });
  } finally { h.restore(); }
});

test('the deciding hit ends the duel without an error, whoever lands it (the frame goes on)', () => {
  // her winning hit on the player: the same code path the browser strip ran into (a TypeError after the last hit)
  const h = harness({ online: false });
  try {
    const clara = new THREE.Group();
    clara.name = 'npc:talkable:morrill-tour-guide'; clara.userData.npcName = 'Clara';
    clara.position.set(140, 18, 517); h.scene.add(clara);
    const duel = h.S.startDuel({ opponentId: 'npc:Clara', firstTo: 1, seconds: 60 });
    let lost = null;
    duel.on('lose', (e) => { lost = e; });
    const errors = [];
    const realError = console.error;
    console.error = (...a) => { errors.push(a.map(String).join(' ')); };
    try {
      // she throws within a few seconds of go; the player stands still. Several tries: her aim wanders.
      for (let i = 0; i < 2400 && !lost && duel.active; i++) assert.doesNotThrow(() => h.sys.update(0.05));
    } finally { console.error = realError; }
    assert.ok(lost || !duel.active, 'the duel ended');
    if (lost) assert.deepEqual(lost.score, { self: 0, opponent: 1 });
    assert.equal(h.S.activeDuel, null);
    assert.deepEqual(errors, []);
    assert.doesNotThrow(() => h.sys.update(0.05));
  } finally { h.restore(); }
});

test('snow lies within 100 m of every start: the free-walk spawn and each residence hall of the First Year', async () => {
  const fs = await import('node:fs');
  const { SNOW_PILES } = await import('./state.js');
  const world = JSON.parse(fs.readFileSync(new URL('../../public/data/world.json', import.meta.url)));
  const august = JSON.parse(fs.readFileSync(new URL('../year/chapter/august.json', import.meta.url)));
  const nearest = (x, z) => Math.min(...SNOW_PILES.map((p) => Math.hypot(p.x - x, p.z - z)));
  assert.ok(nearest(139.9, 507.3) < 10, 'the Quad spawn');
  assert.ok(august.halls.length >= 6);
  for (const hall of august.halls) {
    const place = world.places.find((p) => p.name === hall.place);
    assert.ok(place, hall.place + ' is a place in the world data');
    // the door is on the hall's footprint, within about 40 m of its place point: 60 m to a drift leaves it under 100 m
    assert.ok(nearest(place.x, place.z) <= 60, `${hall.place}: nearest drift ${nearest(place.x, place.z).toFixed(0)} m`);
  }
  assert.equal(new Set(SNOW_PILES.map((p) => p.id)).size, SNOW_PILES.length, 'drift ids are unique');
});

test('without a server too, simulated players leave a bystander alone until the bystander throws', () => {
  // the simulated players roll dice (whom to throw at, when): a fixed sequence makes this the same run every time
  const realRandom = Math.random;
  let seed = 20261204;
  Math.random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const h = harness({ online: false });
  try {
    const targeted = [];
    h.S.on('throw', (t) => { if (!t.isSelf) targeted.push(t); });
    const hitsOnMe = [];
    h.S.on('hit', (e) => { if (e.isSelfHit) hitsOnMe.push(e); });
    // three minutes beside the Quad's snow forts (in their range, out of their line of fire at each other and at
    // the snowmen), doing nothing
    h.engine.player.x = 152; h.engine.player.z = 508;
    h.run(180, 0.05);
    assert.ok(h.S.simBots.length > 0, 'there are simulated players without a server');
    assert.equal(hitsOnMe.length, 0, 'nobody hit the bystander');
    // none of their throws was aimed to land on the player (they throw at each other and at the snowmen)
    const near = (t) => {
      // where the ball comes down, from origin and velocity under gravity
      const g = SNOW_CLIENT_CONSTS.gravity, [ox, oy, oz] = t.origin, [vx, vy, vz] = t.velocity;
      const tf = (vy + Math.sqrt(vy * vy + 2 * g * Math.max(0, oy - 18))) / g;
      return Math.hypot(ox + vx * tf - h.engine.player.x, oz + vz * tf - h.engine.player.z);
    };
    assert.ok(targeted.every((t) => near(t) > 1.5), 'no throw came down on the bystander');
    // the player packs one and throws it: now they are in, and within the next minutes someone throws their way
    h.engine.player.x = 136.6; h.engine.player.z = 510.8;
    h.sys.update(0.05);
    // (a scoop never runs ahead of the clock: the clock moves with these steps)
    withFakeClock((clock) => { h.S.startGather(); for (let i = 0; i < 34; i++) { clock.advance(50); h.sys.update(0.05); } h.S.stopGather(); });
    assert.equal(h.S.carryCount, 1);
    assert.equal(h.S.throwNow(0.4, null), true);
    h.run(1);
    h.engine.player.x = 152; h.engine.player.z = 508;
    targeted.length = 0;
    let aimedAtMe = false;
    for (let i = 0; i < 7200 && !aimedAtMe; i++) { h.sys.update(0.05); aimedAtMe = hitsOnMe.length > 0 || targeted.some((t) => near(t) <= 1.5); }
    assert.ok(aimedAtMe, 'after joining in, a simulated player throws at the player');
  } finally { h.restore(); Math.random = realRandom; }
});

test('a slow client: the ball released in a long frame does not land in that same frame (the server wants 40 ms of flight)', () => {
  const h = harness();
  try {
    // an opponent 10 m in front (the aim locks on), a duel on, three snowballs
    h.engine.net.players.set(7, { id: 7, name: 'Wren', hasPos: true, x: 140, y: 18, z: 517, heading: 0 });
    h.server({ t: 'snow_carry', n: 3 });
    h.server({ t: 'snow_duel', ev: 'start', opp: 7, me: 0, them: 0, firstTo: 3, ms: 60000, go: 0, n: 3 });
    // one update a second (the real clock is replaced: each update sees a second gone by)
    const realNow = performance.now.bind(performance);
    let fake = realNow();
    const stamps = [];
    const origNow = performance.now;
    performance.now = () => fake;
    try {
      h.sys.update(0.05);
      assert.equal(h.S.throwNow(0.5, null), true);
      h.sent.length = 0;
      for (let i = 0; i < 16; i++) { // the throw clip releases after about six engine steps, then the ball flies
        fake += 1000;
        const before = h.sent.length;
        h.sys.update(0.05);
        for (const f of h.sent.slice(before)) stamps.push([f.t, fake]);
      }
    } finally { performance.now = origNow; }
    const thrown = stamps.find(([t]) => t === 'snow_throw');
    const hit = stamps.find(([t]) => t === 'snow_hit');
    assert.ok(thrown, 'the throw went out: ' + JSON.stringify(stamps));
    assert.ok(hit, 'the hit was claimed: ' + JSON.stringify(stamps));
    assert.ok(hit[1] - thrown[1] >= 40, `the hit is claimed ${hit[1] - thrown[1]} ms after the throw, never in the same instant`);
  } finally { h.restore(); }
});

// ---- the clock step (review round 1): a hitch, a fast screen, a long frame before the start ----
// a clock this test advances; every update is told the engine's own step like the engine does
function withFakeClock(fn) {
  const orig = performance.now;
  let t = orig.call(performance);
  performance.now = () => t;
  try { return fn({ now: () => t, advance: (ms) => { t += ms; } }); } finally { performance.now = orig; }
}
const gatherFrames = (h) => h.sent.filter((f) => f.t === 'snow_gather');

test('a scoop is never reported done before the server\'s 1.2 s: a frame hitch before the key press is not part of it', () => {
  withFakeClock((clock) => {
    const h = harness();
    try {
      h.engine.player.x = 136.6; h.engine.player.z = 510.8; // at the spawn drift
      const stamps = [];
      const send0 = h.sent.push.bind(h.sent);
      h.sent.push = (f) => { stamps.push([f.t, f.op || '', clock.now()]); return send0(f); };
      // steady 60 fps, then a 600 ms hitch; X is pressed 20 ms before the first frame after it
      for (let i = 0; i < 10; i++) { clock.advance(16.7); h.sys.update(0.0167); }
      clock.advance(580);
      h.S.startGather();
      clock.advance(20);
      h.sys.update(0.05); // the engine's clamped step for the 600 ms frame
      for (let i = 0; i < 200 && !stamps.some(([t, op]) => t === 'snow_gather' && op === 'done'); i++) { clock.advance(16.7); h.sys.update(0.0167); }
      const start = stamps.find(([t, op]) => t === 'snow_gather' && op === 'start');
      const done = stamps.find(([t, op]) => t === 'snow_gather' && op === 'done');
      assert.ok(start && done, JSON.stringify(stamps));
      assert.ok(done[2] - start[2] >= 1200, `done ${Math.round(done[2] - start[2])} ms after start (the server wants 1200)`);
      assert.ok(done[2] - start[2] <= 1700, 'and not much later than the 1.5 s a scoop takes');
    } finally { h.restore(); }
  });
});

test('a scoop does not run ahead of the clock on a fast screen with frame jitter, nor at one frame a second, nor when the frame time hops across 50 ms', () => {
  // jitterMs: the engine's own work before snow's update takes a random time up to this; a function: that time for
  // frame i. The last four are frame times that hop across the 50 ms clamp from one frame to the next (issue #165:
  // 30 Hz with a 20 ms stall every other frame was reported done after 1167 ms, under the server's 1200).
  const hop = (ms) => (i) => (i % 2 ? ms : 0);
  for (const [name, frameMs, jitterMs] of [['144 Hz', 1000 / 144, 4], ['240 Hz', 1000 / 240, 2.5], ['1 fps', 1000, 0], ['8 fps', 125, 30],
    ['30 Hz, a 20 ms stall every other frame', 1000 / 30, hop(20)], ['30 Hz, a 30 ms stall every other frame', 1000 / 30, hop(30)], ['24 Hz, a 12 ms stall every other frame', 1000 / 24, hop(12)], ['20 Hz, a 45 ms stall every third frame', 50, (i) => (i % 3 === 0 ? 45 : 0)]]) {
    withFakeClock((clock) => {
      const h = harness();
      try {
        h.engine.player.x = 136.6; h.engine.player.z = 510.8;
        const stamps = [];
        const send0 = h.sent.push.bind(h.sent);
        h.sent.push = (f) => { stamps.push([f.t, f.op || '', clock.now()]); return send0(f); };
        let seed = 7;
        const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
        // the engine measures its step at the top of the frame; snow reads the clock after the engine's own work,
        // which takes a different time every frame (the jitter)
        let lastFrameAt = clock.now(), frameNo = 0;
        const frame = () => {
          clock.advance(frameMs);
          const dt = Math.min(0.05, (clock.now() - lastFrameAt) / 1000); lastFrameAt = clock.now();
          const work = typeof jitterMs === 'function' ? jitterMs(frameNo++) : rnd() * jitterMs; clock.advance(work);
          h.sys.update(dt);
          clock.advance(-work);
        };
        for (let i = 0; i < 5; i++) frame();
        h.S.startGather();
        for (let i = 0; i < 2000 && !stamps.some(([t, op]) => t === 'snow_gather' && op === 'done'); i++) frame();
        const start = stamps.find(([t, op]) => t === 'snow_gather' && op === 'start');
        const done = stamps.find(([t, op]) => t === 'snow_gather' && op === 'done');
        assert.ok(start && done, name + ': ' + JSON.stringify(stamps));
        const ms = done[2] - start[2];
        assert.ok(ms >= 1200 && ms <= 6500, `${name}: done ${Math.round(ms)} ms after start (the server accepts 1200 to 6500)`);
        // and not under the 1.5 s a scoop takes by more than one step of the pose clip (which may end it 51 ms early)
        assert.ok(ms >= 1440, `${name}: done ${Math.round(ms)} ms after start, the scoop takes 1500`);
      } finally { h.restore(); }
    });
  }
});

test('a long frame before the duel starts does not eat the start count', () => {
  withFakeClock((clock) => {
    const h = harness();
    try {
      h.sys.update(0.05);
      clock.advance(3200); // the tab was busy for 3.2 s; then the server's start frame arrives
      h.server({ t: 'snow_duel', ev: 'start', opp: 7, me: 0, them: 0, firstTo: 3, ms: 60000, go: 3000, n: 3 });
      clock.advance(50);
      h.sys.update(0.05);
      const d = h.S.activeDuel;
      assert.ok(d.countdown > 2.8 && d.countdown <= 3, 'the count is still about 3 s: ' + d.countdown);
      assert.equal(d.remainingSeconds, 60);
      // from here it follows the clock, also in long frames
      clock.advance(1000); h.sys.update(0.05);
      clock.advance(1000); h.sys.update(0.05);
      assert.ok(Math.abs(d.countdown - 0.95) < 0.1, 'two seconds later: ' + d.countdown);
    } finally { h.restore(); }
  });
});

test('the connection dropping ends a server duel at once, also when no frame is drawn (a hidden tab)', () => {
  const h = harness();
  try {
    h.server({ t: 'snow_duel', ev: 'start', opp: 7, me: 0, them: 0, firstTo: 3, ms: 60000, go: 0, n: 3 });
    const d = h.S.activeDuel;
    let why = null;
    d.on('abort', (e) => { why = e.reason; });
    h.sent.length = 0;
    // the tab is hidden: no update runs. The socket drops and comes back, and a fresh snow_cfg arrives.
    h.engine.net.state = 'offline'; h.emit('state', 'offline');
    assert.equal(why, 'left', 'ended when the socket went, without waiting for a frame');
    assert.equal(h.S.activeDuel, null);
    assert.equal(h.S.canDuel('npc:Clara'), true, 'nothing is left hanging');
    assert.deepEqual(h.sent, [], 'and nothing is sent into the dead socket');
    h.engine.net.state = 'online'; h.emit('state', 'online');
    h.server({ t: 'snow_cfg', on: true, opt: false, carry: 0, maxCarry: 5, piles: [] });
    assert.equal(h.S.activeDuel, null);
    // the same when only the fresh snow_cfg is seen (the state events were missed)
    const opt = h.sent.find((f) => f.t === 'snow_opt');
    h.server({ t: 'snow_opt', id: 10, on: true, seq: opt.seq });
    h.server({ t: 'snow_duel', ev: 'start', opp: 7, me: 0, them: 0, firstTo: 3, ms: 60000, go: 0, n: 3 });
    let why2 = null;
    h.S.activeDuel.on('abort', (e) => { why2 = e.reason; });
    h.server({ t: 'snow_cfg', on: true, opt: true, carry: 0, maxCarry: 5, piles: [] });
    assert.equal(why2, 'left');
    assert.equal(h.S.activeDuel, null);
  } finally { h.restore(); }
});

test('a server duel whose end never arrives does not hang at 0:00: ten seconds on the clock past it, it is over here', () => {
  withFakeClock((clock) => {
    const h = harness();
    try {
      const run = (seconds) => { for (let t = 0; t < seconds - 1e-9; t += 0.05) { clock.advance(50); h.sys.update(0.05); } };
      h.sys.update(0.05);
      h.server({ t: 'snow_duel', ev: 'start', opp: 7, me: 0, them: 0, firstTo: 3, ms: 20000, go: 0, n: 3 });
      const d = h.S.activeDuel;
      let why = null;
      d.on('abort', (e) => { why = e.reason; });
      run(20.1);
      assert.equal(d.remainingSeconds, 0);
      assert.equal(d.active, true, 'at 0:00 it waits for the server');
      run(9);
      assert.equal(d.active, true);
      h.sent.length = 0;
      run(1.5);
      assert.equal(why, 'ended');
      assert.equal(h.S.activeDuel, null);
    } finally { h.restore(); }
  });
});

test('one very long frame across the end of a server duel does not make this side leave: the server\'s end frame wins', () => {
  // seen in the two-browser run on a stalling machine: a 12 s frame carried the clock past 0:00 and the old guard
  // counted the whole frame as overtime, so the client left the duel (and told the server) the instant it ended
  withFakeClock((clock) => {
    const h = harness();
    try {
      h.sys.update(0.05);
      h.server({ t: 'snow_duel', ev: 'start', opp: 7, me: 0, them: 0, firstTo: 3, ms: 60000, go: 3000, n: 3 });
      const d = h.S.activeDuel;
      const ends = [];
      for (const ev of ['win', 'lose', 'abort']) d.on(ev, (e) => ends.push([ev, e.reason]));
      for (let t = 0; t < 51; t += 0.05) { clock.advance(50); h.sys.update(0.05); }
      h.sent.length = 0;
      clock.advance(12000); h.sys.update(0.05); // the frame that took 12 s: the clock is now at 0:00
      assert.equal(d.remainingSeconds, 0);
      assert.equal(d.active, true, 'still on: the server has the say');
      assert.deepEqual(h.sent, [], 'nothing was sent');
      clock.advance(40); h.sys.update(0.04);
      assert.equal(d.active, true);
      // the server's frame, which was already on its way, ends it as it should
      h.server({ t: 'snow_duel', ev: 'end', opp: 7, me: 0, them: 0, result: 'tie', reason: 'time' });
      assert.deepEqual(ends, [['abort', 'tie']]);
      assert.deepEqual(h.sent, []);
      // and a tab that comes back minutes later with no end frame: the first frame only notes 0:00, the guard needs
      // ten more seconds of clock
      h.server({ t: 'snow_duel', ev: 'start', opp: 7, me: 0, them: 0, firstTo: 3, ms: 60000, go: 0, n: 3 });
      const d2 = h.S.activeDuel;
      clock.advance(200000); h.sys.update(0.05);
      assert.equal(d2.active, true);
      for (let t = 0; t < 9.5; t += 0.05) { clock.advance(50); h.sys.update(0.05); }
      assert.equal(d2.active, true);
      for (let t = 0; t < 1; t += 0.05) { clock.advance(50); h.sys.update(0.05); }
      assert.equal(d2.active, false);
    } finally { h.restore(); }
  });
});

test('a campus character duel that cannot even be asked for starts nothing; the 20 s wait begins when the server says yes', () => {
  const h = harness();
  try {
    const events = [];
    h.S.on('duel', (d) => events.push(d.state));
    // the socket cannot take the request (the opt-in is being withdrawn: canEmitAction is false)
    h.S.setOptIn(false); h.S.setOptIn(true);
    const sentBefore = h.sent.filter((f) => f.t === 'snow_duel').length;
    const d0 = h.S.startDuel({ opponentId: 'npc:Clara' });
    assert.equal(d0, null, 'a request the socket cannot take starts nothing');
    assert.deepEqual(events, [], 'no duel was shown and none ended');
    assert.equal(h.sent.filter((f) => f.t === 'snow_duel').length, sentBefore);
    assert.equal(h.S.soloDuelWait(), 0, 'no wait was started');
  } finally { h.restore(); }
  const h2 = harness();
  try {
    const d = h2.S.startDuel({ opponentId: 'npc:Clara' });
    assert.ok(d);
    assert.equal(h2.S.soloDuelWait(), 0, 'asked, not yet granted: no wait yet');
    h2.server({ t: 'snow_carry', n: 3, duel: true });
    assert.ok(h2.S.soloDuelWait() > 15);
    // a refusal starts no wait on this side either (the server keeps its own)
    d.abort();
  } finally { h2.restore(); }
});

// ---- review round 2 ----
test('a score that arrives while no frame was drawn sets the clock as of its arrival: the pause before it is not counted again', () => {
  withFakeClock((clock) => {
    const h = harness();
    try {
      h.sys.update(0.05);
      h.server({ t: 'snow_duel', ev: 'start', opp: 7, me: 0, them: 0, firstTo: 3, ms: 60000, go: 0, n: 3 });
      const d = h.S.activeDuel;
      for (let t = 0; t < 5; t += 0.05) { clock.advance(50); h.sys.update(0.05); }
      // the tab stops drawing for 35 s; a score frame with 28 s on the server's clock arrives just before the next frame
      clock.advance(35000);
      h.server({ t: 'snow_duel', ev: 'score', opp: 7, me: 0, them: 1, left: 28000 });
      assert.equal(d.remainingSeconds, 28);
      h.sent.length = 0;
      clock.advance(5); h.sys.update(0.05);
      assert.ok(d.remainingSeconds > 27.9, 'the first frame after the pause still shows about 28 s: ' + d.remainingSeconds);
      // ten seconds later the duel is on, with 18 s left, and nothing was sent
      for (let t = 0; t < 10; t += 0.05) { clock.advance(50); h.sys.update(0.05); }
      assert.equal(d.active, true);
      assert.ok(Math.abs(d.remainingSeconds - 18) < 0.3, 'about 18 s left: ' + d.remainingSeconds);
      assert.deepEqual(h.sent, [], 'this side did not end the duel');
      // a 0:00 seen before a later score frame is forgotten by it
      clock.advance(40000); h.sys.update(0.05);
      assert.equal(d.remainingSeconds, 0);
      clock.advance(9000); h.sys.update(0.05);
      h.server({ t: 'snow_duel', ev: 'score', opp: 7, me: 1, them: 1, left: 12000 });
      clock.advance(2000); h.sys.update(0.05);
      assert.equal(d.active, true, 'the guard started over with the new clock');
      assert.deepEqual(h.sent, []);
    } finally { h.restore(); }
  });
});

test('a point-blank hit is claimed after the ball has flown the server\'s 40 ms, at any frame rate, never in the throw\'s instant', () => {
  for (const [name, frameMs, dist] of [['1 fps, 1.0 m', 1000, 1.0], ['1 fps, 1.5 m', 1000, 1.5], ['20 fps, 1.25 m', 50, 1.25], ['60 fps, 1.0 m', 16.7, 1.0]]) {
    withFakeClock((clock) => {
      const h = harness();
      try {
        h.engine.net.players.set(7, { id: 7, name: 'Wren', hasPos: true, x: 140, y: 18, z: 507 + dist, heading: 0 });
        h.server({ t: 'snow_carry', n: 3 });
        const stamps = [];
        const push0 = h.sent.push.bind(h.sent);
        h.sent.push = (f) => { stamps.push([f.t, clock.now()]); return push0(f); };
        h.sys.update(0.05);
        assert.equal(h.S.throwNow(0.5, [0, 0.05, 1]), true); // straight at the person in front
        for (let i = 0; i < 400 && !stamps.some(([t]) => t === 'snow_hit'); i++) { clock.advance(frameMs); h.sys.update(Math.min(0.05, frameMs / 1000)); }
        const thrown = stamps.find(([t]) => t === 'snow_throw'), hit = stamps.find(([t]) => t === 'snow_hit');
        assert.ok(thrown && hit, name + ': ' + JSON.stringify(stamps));
        assert.ok(hit[1] - thrown[1] >= 40, `${name}: claimed ${Math.round(hit[1] - thrown[1])} ms after the throw`);
      } finally { h.restore(); }
    });
  }
});

test('a scoop\'s bar never moves back, also when the clock itself steps back; and it is not done early for that', () => {
  withFakeClock((clock) => {
    const h = harness();
    try {
      h.engine.player.x = 136.6; h.engine.player.z = 510.8; // at the spawn drift
      h.sys.update(0.05);
      const frame = (ms) => { clock.advance(ms); h.sys.update(Math.min(0.05, Math.max(0.001, ms / 1000))); return h.S.getState().gatherProgress; };
      const t0 = clock.now();
      h.S.startGather();
      let p = 0;
      for (let i = 0; i < 15; i++) p = frame(50); // 0.75 s: half way
      assert.ok(p > 0.45 && p < 0.55, 'half way: ' + p);
      clock.advance(-400); // the clock steps back
      let low = p;
      for (let i = 0; i < 40 && h.S.getState().gathering; i++) { const q = frame(50); if (h.S.getState().gathering) { assert.ok(q >= low - 1e-9, `the bar went back from ${low} to ${q}`); low = q; } }
      const done = h.sent.filter((f) => f.t === 'snow_gather' && f.op === 'done');
      assert.equal(done.length, 1, 'the scoop is done once the clock has caught up');
      assert.ok(clock.now() - t0 >= 1500 - 51, 'and not before 1.5 s on the clock since it began: ' + (clock.now() - t0));
    } finally { h.restore(); }
  });
});

// ---- going live: the final review's findings 1 and 2 ----
test('a duel start carries the invite it comes from, and the duel event passes it on', () => {
  const h = harness();
  try {
    const seen = [];
    h.S.on('duel', (d) => { if (d.state === 'start') seen.push([d.opponentId, d.inviteId, d.server]); });
    h.server({ t: 'snow_duel', ev: 'start', opp: 7, me: 0, them: 0, firstTo: 3, ms: 60000, go: 3000, n: 3, inv: '1zgc' });
    assert.deepEqual(seen, [['player:7', '1zgc', true]]);
    h.S.activeDuel.abort('aborted');
    // a start without one (an older server, or a duel not started from an invite) says null
    h.server({ t: 'snow_duel', ev: 'start', opp: 7, me: 0, them: 0, firstTo: 3, ms: 60000, go: 3000, n: 3 });
    assert.deepEqual(seen[1], ['player:7', null, true]);
    // and a value that is not a short string is not passed on
    h.S.activeDuel.abort('aborted');
    h.server({ t: 'snow_duel', ev: 'start', opp: 7, me: 0, them: 0, firstTo: 3, ms: 60000, go: 3000, n: 3, inv: { a: 1 } });
    assert.equal(seen[2][1], null);
  } finally { h.restore(); }
});

test('a duel with a campus character ends with its connection: the server has forgotten it, so no invite can land on top of it', () => {
  for (const how of ['offline', 'new connection']) {
    const h = harness();
    try {
      const events = [];
      h.S.on('duel', (d) => events.push([d.state, d.reason || '']));
      const d = h.S.startDuel({ opponentId: 'npc:Clara' });
      assert.ok(d, 'the duel began');
      h.server({ t: 'snow_carry', n: 3, duel: true });
      assert.equal(h.S.activeDuel?.active, true);
      h.sent.length = 0;
      if (how === 'offline') { h.engine.net.state = 'reconnecting'; h.emit('state', 'reconnecting'); }
      else h.server({ t: 'snow_cfg', on: true, opt: false, carry: 0, maxCarry: 5, piles: [] }); // a fresh connection's first frame
      assert.equal(h.S.activeDuel, null, how + ': the duel is over here, at once, without a drawn frame');
      assert.deepEqual(events.at(-1), ['abort', 'offline'], how);
      assert.equal(h.sent.filter((f) => f.t === 'snow_duel').length, 0, how + ': nothing to tell a server that has no such duel');
    } finally { h.restore(); }
  }
  // without a server the same duel runs by itself and no connection can end it
  const off = harness({ online: false });
  try {
    assert.ok(off.S.startDuel({ opponentId: 'npc:Clara' }));
    off.run(1);
    assert.equal(off.S.activeDuel?.active, true);
  } finally { off.restore(); }
});

test('Leave that the socket cannot take is sent again until it reached the server (campus character and presence player)', () => {
  withFakeClock((clock) => {
    const h = harness();
    try {
      // 1. a campus character: the socket's buffer is full when the player leaves
      const d = h.S.startDuel({ opponentId: 'npc:Clara' });
      h.server({ t: 'snow_carry', n: 3, duel: true });
      h.sent.length = 0;
      h.ws.bufferedAmount = 65537;
      d.abort('aborted');
      assert.equal(h.S.activeDuel, null, 'the fight is over on this screen');
      assert.equal(h.sent.length, 0, 'the socket took nothing');
      // a new one cannot begin while the old one's end is still owed (the server would count them as one)
      clock.advance(25000);
      assert.equal(h.S.startDuel({ opponentId: 'npc:Clara' }), null);
      for (let i = 0; i < 5; i++) { clock.advance(50); h.sys.update(0.05); }
      assert.equal(h.sent.length, 0, 'still blocked: still nothing');
      h.ws.bufferedAmount = 0;
      clock.advance(50); h.sys.update(0.05);
      assert.deepEqual(h.sent.filter((f) => f.t === 'snow_duel'), [{ t: 'snow_duel', op: 'end' }], 'the end went out once the socket took it');
      for (let i = 0; i < 5; i++) { clock.advance(50); h.sys.update(0.05); }
      assert.equal(h.sent.filter((f) => f.t === 'snow_duel').length, 1, 'and only once');

      // 2. a presence player: the same for the server's duel
      h.server({ t: 'snow_duel', ev: 'start', opp: 7, me: 0, them: 0, firstTo: 3, ms: 60000, go: 0, n: 3, inv: 'a1' });
      h.sent.length = 0;
      h.ws.bufferedAmount = 65537;
      h.S.activeDuel.abort('aborted');
      assert.equal(h.sent.length, 0);
      h.ws.bufferedAmount = 0;
      clock.advance(50); h.sys.update(0.05);
      assert.deepEqual(h.sent.filter((f) => f.t === 'snow_duel'), [{ t: 'snow_duel', opp: 7, op: 'end' }]);

      // 3. an unsent end must never end a NEW duel with the same player
      h.server({ t: 'snow_duel', ev: 'start', opp: 7, me: 0, them: 0, firstTo: 3, ms: 60000, go: 0, n: 3, inv: 'a2' });
      h.ws.bufferedAmount = 65537;
      h.S.activeDuel.abort('aborted');
      h.sent.length = 0;
      h.server({ t: 'snow_duel', ev: 'start', opp: 7, me: 0, them: 0, firstTo: 3, ms: 60000, go: 0, n: 3, inv: 'a3' });
      h.ws.bufferedAmount = 0;
      for (let i = 0; i < 5; i++) { clock.advance(50); h.sys.update(0.05); }
      assert.equal(h.sent.filter((f) => f.t === 'snow_duel').length, 0, 'the old end was dropped when the new duel began');
      assert.equal(h.S.activeDuel?.active, true);

      // 4. the connection goes while an end is owed: the server ends everything of a socket itself, nothing is sent later
      h.ws.bufferedAmount = 65537;
      h.S.activeDuel.abort('aborted');
      h.engine.net.state = 'reconnecting'; h.emit('state', 'reconnecting');
      h.ws.bufferedAmount = 0; h.engine.net.state = 'online';
      h.sent.length = 0;
      for (let i = 0; i < 5; i++) { clock.advance(50); h.sys.update(0.05); }
      assert.equal(h.sent.filter((f) => f.t === 'snow_duel').length, 0);
    } finally { h.restore(); }
  });
});

// ---- going live, last round (the review of 13dbbc14) ----
test('a campus character duel begun while the connection was away ends when the new connection begins', () => {
  const h = harness();
  try {
    const events = [];
    h.S.on('duel', (d) => events.push([d.state, d.reason || '']));
    // the socket drops; the player starts a duel with a campus character meanwhile (no server to ask: it runs here)
    h.engine.net.state = 'reconnecting'; h.emit('state', 'reconnecting');
    h.sent.length = 0;
    const d = h.S.startDuel({ opponentId: 'npc:Clara' });
    assert.ok(d, 'the duel began offline');
    h.run(1);
    assert.equal(h.S.activeDuel?.active, true, 'and runs by itself while there is no connection');
    assert.equal(h.sent.filter((f) => f.t === 'snow_duel').length, 0);
    // the connection is back: its first frame. The new connection holds no lease for this duel, so an invite from
    // another player could land on top of it: it ends here, at once
    h.engine.net.state = 'online'; h.emit('state', 'online');
    h.server({ t: 'snow_cfg', on: true, opt: false, carry: 0, maxCarry: 5, piles: [] });
    assert.equal(h.S.activeDuel, null);
    assert.deepEqual(events.at(-1), ['abort', 'offline']);
    assert.equal(h.sent.filter((f) => f.t === 'snow_duel').length, 0, 'nothing to end on a server that never had it');
    // and a server duel can begin right after
    h.server({ t: 'snow_duel', ev: 'start', id: 5, opp: 7, me: 0, them: 0, firstTo: 3, ms: 60000, go: 0, n: 3, inv: 'x1' });
    assert.equal(h.S.activeDuel?.active, true);
    assert.deepEqual(events.at(-1), ['start', '']);
  } finally { h.restore(); }
});

test('Leave names the duel it means: the start frame\'s number goes back in the end message, also when it had to wait', () => {
  withFakeClock((clock) => {
    const h = harness();
    try {
      h.server({ t: 'snow_duel', ev: 'start', id: 41, opp: 7, me: 0, them: 0, firstTo: 3, ms: 60000, go: 0, n: 3, inv: 'a1' });
      h.sent.length = 0;
      h.S.activeDuel.abort('aborted');
      assert.deepEqual(h.sent.filter((f) => f.t === 'snow_duel'), [{ t: 'snow_duel', opp: 7, op: 'end', id: 41 }]);
      // one that had to wait for the socket carries the number of ITS duel
      h.server({ t: 'snow_duel', ev: 'start', id: 42, opp: 7, me: 0, them: 0, firstTo: 3, ms: 60000, go: 0, n: 3, inv: 'a2' });
      h.sent.length = 0;
      h.ws.bufferedAmount = 65537;
      h.S.activeDuel.abort('aborted');
      assert.equal(h.sent.length, 0);
      h.ws.bufferedAmount = 0;
      clock.advance(50); h.sys.update(0.05);
      assert.deepEqual(h.sent.filter((f) => f.t === 'snow_duel'), [{ t: 'snow_duel', opp: 7, op: 'end', id: 42 }]);
      // a server that numbers nothing (an older one): the end goes without a number, as before
      h.server({ t: 'snow_duel', ev: 'start', opp: 7, me: 0, them: 0, firstTo: 3, ms: 60000, go: 0, n: 3 });
      h.sent.length = 0;
      h.S.activeDuel.abort('aborted');
      assert.deepEqual(h.sent.filter((f) => f.t === 'snow_duel'), [{ t: 'snow_duel', opp: 7, op: 'end' }]);
      // a number that is no positive integer is not passed back
      h.server({ t: 'snow_duel', ev: 'start', id: 'x', opp: 7, me: 0, them: 0, firstTo: 3, ms: 60000, go: 0, n: 3 });
      h.sent.length = 0;
      h.S.activeDuel.abort('aborted');
      assert.deepEqual(h.sent.filter((f) => f.t === 'snow_duel'), [{ t: 'snow_duel', opp: 7, op: 'end' }]);
    } finally { h.restore(); }
  });
});

test('closing the snow system with a duel on leaves no end waiting to be sent again', () => {
  withFakeClock((clock) => {
    const h = harness();
    let restored = false;
    try {
      h.server({ t: 'snow_duel', ev: 'start', id: 9, opp: 7, me: 0, them: 0, firstTo: 3, ms: 60000, go: 0, n: 3 });
      h.ws.bufferedAmount = 65537; // the socket takes nothing: the abort in dispose queues its end
      h.sent.length = 0;
      h.restore(); restored = true;
      h.ws.bufferedAmount = 0;
      clock.advance(5000);
      assert.equal(h.sent.filter((f) => f.t === 'snow_duel').length, 0, 'nothing is sent by a system that is gone');
    } finally { if (!restored) h.restore(); }
  });
});

// ---- going live: the review of 032aaf47 ----
test('the server\'s answer to an earlier campus-character duel does not answer the one running now', () => {
  withFakeClock((clock) => {
    const h = harness();
    try {
      // she is invited, the player leaves before the server answered, and invites her again at once
      const x = h.S.startDuel({ opponentId: 'npc:Clara' });
      x.abort('aborted');
      const y = h.S.startDuel({ opponentId: 'npc:Clara' });
      assert.ok(y, 'the second duel is on screen while its request is on the way');
      assert.deepEqual(h.sent.filter((f) => f.t === 'snow_duel').map((f) => f.op), ['solo', 'end', 'solo']);
      const events = [];
      h.S.on('duel', (d) => events.push([d.state, d.reason || '']));
      // the server: yes to the first (already left), no to the second (20 s have not passed)
      h.server({ t: 'snow_carry', n: 3, duel: true });
      assert.equal(y.active, true, 'the first answer is not the second duel\'s');
      h.server({ t: 'snow_carry', n: 3, duel: false });
      assert.equal(y.active, false, 'the refusal ends the duel it refuses');
      assert.deepEqual(events.at(-1), ['abort', 'no_start']);
      assert.equal(h.S.activeDuel, null);
      // the usual case still holds: one request, one yes
      clock.advance(25000);
      const z = h.S.startDuel({ opponentId: 'npc:Clara' });
      h.server({ t: 'snow_carry', n: 3, duel: true });
      assert.equal(z.active, true);
      // and a no for it ends it
      z.abort('aborted');
      clock.advance(25000);
      const w = h.S.startDuel({ opponentId: 'npc:Clara' });
      h.server({ t: 'snow_carry', n: 3, duel: false });
      assert.equal(w.active, false);
    } finally { h.restore(); }
  });
});

test('while connected a campus-character duel is never longer than the server counts the player as busy', async () => {
  const { SNOW_LIMITS } = await import('../../server/snow/protocol.js');
  const h = harness();
  try {
    const d = h.S.startDuel({ opponentId: 'npc:Clara', seconds: 120 });
    h.server({ t: 'snow_carry', n: 3, duel: true });
    assert.equal(d.seconds, 60);
    assert.ok((d.seconds + SNOW_CLIENT_CONSTS.duelCountdownS) * 1000 < SNOW_LIMITS.soloDuelMs, 'the start count and the fight fit in the lease');
    h.run(SNOW_CLIENT_CONSTS.duelCountdownS + 60.2);
    assert.equal(d.active, false, 'over by the clock before the lease runs out');
  } finally { h.restore(); }
  // the default length is unchanged, and with no server the asked-for length stands (nobody can invite there)
  const h2 = harness();
  try { assert.equal(h2.S.startDuel({ opponentId: 'npc:Clara' }).seconds, 60); } finally { h2.restore(); }
  const off = harness({ online: false });
  try { assert.equal(off.S.startDuel({ opponentId: 'npc:Clara', seconds: 120 }).seconds, 120); } finally { off.restore(); }
});
