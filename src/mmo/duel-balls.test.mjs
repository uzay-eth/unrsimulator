// The duel panel's row of dots: how many snowballs the opponent holds (issue #157). Against a presence player the
// number is the server's (snow_duel `carry` frames) and unknown without them; a campus character is counted here,
// and while connected her scoops leave the drift's stock to the server.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { installSnowSocketHook } from '../snow/net.js';
import { createSnowSystem } from '../snow/system.js';
import { adapt, activeDuel, ballsWords } from './duel.js';

// the harness of src/snow/duel.test.mjs: the snow system on a fake engine and a fake socket
function harness({ online = true } = {}) {
  const prev = { window: globalThis.window, document: globalThis.document, WebSocket: globalThis.WebSocket };
  const sent = [];
  const netListeners = new Map();
  const target = (map) => ({
    addEventListener(ev, fn) { if (!map.has(ev)) map.set(ev, new Set()); map.get(ev).add(fn); },
    removeEventListener(ev, fn) { map.get(ev)?.delete(fn); },
  });
  const win = target(new Map());
  globalThis.window = { addEventListener: win.addEventListener, removeEventListener: win.removeEventListener };
  globalThis.document = { activeElement: null, querySelector: () => null };
  const wsUrl = 'ws://test-duel-balls-' + Math.random().toString(36).slice(2) + '.local/ws';
  class FakeWS { constructor(url) { this.url = url; this.readyState = 1; this.bufferedAmount = 0; } addEventListener() {} send(str) { sent.push(JSON.parse(str)); } }
  globalThis.WebSocket = FakeWS;
  installSnowSocketHook();
  new globalThis.WebSocket(wsUrl);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 500);
  camera.position.set(140, 20, 500); camera.lookAt(140, 19, 520); camera.updateMatrixWorld(true);
  const avatar = new THREE.Group(); scene.add(avatar);
  const emit = (ev, payload) => { for (const fn of [...(netListeners.get(ev) || [])]) fn(payload); };
  const engine = {
    playing: true, params: new URLSearchParams('snowmonth=12'), scene, camera,
    renderer: { domElement: target(new Map()) }, events: new EventTarget(),
    player: { x: 140, y: 18, z: 507, heading: -Math.PI / 2, speed: 0, mode: 'walk' },
    avatar: { object: avatar }, adventurer: () => false,
    atmosphere: { getState: () => ({ weather: { code: 0 } }) },
    _netUrl: wsUrl,
    net: online ? { selfId: 10, state: 'online', players: new Map([[7, { id: 7, name: 'Wren', hasPos: true, x: 150, y: 18, z: 507, heading: 0 }]]), on(ev, fn) { if (!netListeners.has(ev)) netListeners.set(ev, new Set()); netListeners.get(ev).add(fn); return () => netListeners.get(ev)?.delete(fn); } } : null,
    npcs: { driveTalkable: () => true },
    ctx: { THREE, scene, quality: 'low', heightAt: () => 18, normalAt: () => new THREE.Vector3(0, 1, 0), renoNow: () => new Date('2026-12-03T18:00:00Z'), events: new EventTarget() },
  };
  const sys = createSnowSystem(engine, {});
  if (online) {
    emit('message', { t: 'snow_cfg', on: true, opt: false, carry: 0, maxCarry: 5, piles: [] });
    const opt = sent.find((f) => f.t === 'snow_opt');
    emit('message', { t: 'snow_opt', id: 10, on: true, seq: opt.seq });
    sent.length = 0;
  } else sys.api.setOptIn(true);
  return {
    sys, S: sys.api, engine, scene, sent,
    server: (m) => emit('message', m),
    restore() { sys.dispose(); globalThis.window = prev.window; globalThis.document = prev.document; globalThis.WebSocket = prev.WebSocket; },
  };
}
const START = { t: 'snow_duel', ev: 'start', opp: 7, me: 0, them: 0, id: 4, firstTo: 3, ms: 60000, go: 3000, n: 3 };

test('the words under the dots', () => {
  assert.equal(ballsWords('Clara', 3), 'Clara holds 3 snowballs');
  assert.equal(ballsWords('Clara', 1), 'Clara holds 1 snowball');
  assert.equal(ballsWords('Sage Quail 32', 0), 'Sage Quail 32 has no snowballs');
});

test('the panel\'s handle passes the count on, and says "not known" for anything that is no count', () => {
  const real = (v) => ({ id: 'd', opponentId: 'player:7', firstTo: 3, seconds: 60, score: { self: 0, opponent: 0 }, on: () => () => {}, opponentSnowballs: v });
  assert.equal(adapt(real(2)).opponentSnowballs, 2);
  assert.equal(adapt(real(0)).opponentSnowballs, 0);
  for (const v of [null, undefined, NaN, -1, 2.5, '3']) assert.equal(adapt(real(v)).opponentSnowballs, null, String(v));
  assert.equal(adapt(real(1)).maxSnowballs, 5, 'five dots when the handle does not say how many');
  assert.equal(adapt({ ...real(1), maxSnowballs: 4 }).maxSnowballs, 4);
  // a handle of a snow system that knows nothing of counts: no dots
  const old = real(1); delete old.opponentSnowballs;
  assert.equal(adapt(old).opponentSnowballs, null);
});

test('against a presence player the count is the server\'s: unknown until it says, then exactly what it says', () => {
  const h = harness();
  try {
    h.server({ t: 'snow_carry', n: 3 });
    h.server(START);
    const duel = h.S.activeDuel, panel = activeDuel({ snow: h.S });
    assert.ok(duel && duel.external);
    assert.equal(duel.maxSnowballs, 5);
    // a server that sends no count (one from before this change): not known, so the panel shows no dots
    assert.equal(duel.opponentSnowballs, null);
    assert.equal(panel.opponentSnowballs, null);
    // what this client sees of the opponent's throws and scoops nearby does not make a count out of nothing
    h.server({ t: 'snow_throw', id: 7, s: 1, o: [150, 19.4, 507], v: [-10, 4, 0] });
    assert.equal(duel.opponentSnowballs, null);
    // the server's count
    h.server({ t: 'snow_duel', ev: 'carry', opp: 7, me: 0, them: 0, n: 3 });
    assert.equal(duel.opponentSnowballs, 3);
    assert.equal(panel.opponentSnowballs, 3);
    assert.equal(h.S.getCarryCount('player:7'), 3, 'getCarryCount agrees');
    h.server({ t: 'snow_duel', ev: 'carry', opp: 7, me: 0, them: 0, n: 2 });
    // the relayed throw that goes with it (either order) does not count it down a second time
    h.server({ t: 'snow_throw', id: 7, s: 2, o: [150, 19.4, 507], v: [-10, 4, 0] });
    assert.equal(duel.opponentSnowballs, 2);
    h.server({ t: 'snow_gather', id: 7, op: 'done', pid: 'quad-spawn-edge' });
    assert.equal(duel.opponentSnowballs, 2, 'only the server\'s frame changes it');
    h.server({ t: 'snow_duel', ev: 'carry', opp: 7, me: 0, them: 0, n: 0 });
    assert.equal(duel.opponentSnowballs, 0);
    // frames that are no count, or about someone else, change nothing; more than can be carried is five
    h.server({ t: 'snow_duel', ev: 'carry', opp: 7, me: 0, them: 0 });
    h.server({ t: 'snow_duel', ev: 'carry', opp: 7, me: 0, them: 0, n: -2 });
    h.server({ t: 'snow_duel', ev: 'carry', opp: 7, me: 0, them: 0, n: 1.5 });
    h.server({ t: 'snow_duel', ev: 'carry', opp: 8, me: 0, them: 0, n: 4 });
    assert.equal(duel.opponentSnowballs, 0);
    h.server({ t: 'snow_duel', ev: 'carry', opp: 7, me: 0, them: 0, n: 9 });
    assert.equal(duel.opponentSnowballs, 5);
    // the count frame is not a score and not an end
    assert.deepEqual(duel.score, { self: 0, opponent: 0 });
    assert.equal(duel.active, true);
    // over: nothing to show; a new duel starts unknown again
    h.server({ t: 'snow_duel', ev: 'end', opp: 7, me: 0, them: 3, result: 'lose', reason: 'score' });
    assert.equal(duel.opponentSnowballs, null);
    h.server({ ...START, id: 5 });
    assert.equal(h.S.activeDuel.opponentSnowballs, null, 'the last duel\'s count is not this one\'s');
  } finally { h.restore(); }
});

// a duel with Clara long enough that she runs out, jogs to a drift and packs: what she holds, sampled every step
function playClara(h, seconds) {
  const clara = new THREE.Group();
  clara.name = 'npc:talkable:morrill-tour-guide'; clara.userData.npcName = 'Clara'; clara.userData.npcId = 'morrill-tour-guide';
  clara.position.set(140, 18, 517); h.scene.add(clara);
  const stock0 = new Map(h.S.piles.map((p) => [p.id, p.stock]));
  const duel = h.S.startDuel({ opponentId: 'npc:Clara', firstTo: 10, seconds: 60, opponentName: 'Clara' });
  assert.ok(duel, 'the duel started');
  if (h.engine.net) h.server({ t: 'snow_carry', n: 3, duel: true });
  // held: her count each time it changed; taken: every snowball that left a drift of this client, step by step
  // (offline a drift grows back meanwhile, so the stock at the end says less)
  const held = [];
  let taken = 0;
  const last = new Map(stock0);
  for (let t = 0; t < seconds; t += 0.05) {
    h.sys.update(0.05);
    if (!duel.active) break; // (a slow machine: the duel's own minute is over)
    const n = duel.opponentSnowballs;
    if (n !== held.at(-1)) held.push(n);
    for (const p of h.S.piles) { if (p.stock < last.get(p.id)) taken += last.get(p.id) - p.stock; last.set(p.id, p.stock); }
  }
  let packed = 0;
  for (let i = 1; i < held.length; i++) if (held[i] > held[i - 1]) packed += held[i] - held[i - 1];
  return { duel, held, taken, packed };
}

test('a campus character is counted here: three at the start, down with each throw, up when she packs', () => {
  const h = harness({ online: false });
  try {
    const r = playClara(h, 55);
    assert.equal(r.held[0], 3, 'she starts with the duel\'s three: ' + JSON.stringify(r.held));
    assert.ok(r.held.includes(0), 'she ran out: ' + JSON.stringify(r.held));
    assert.ok(r.packed >= 1, 'and packed again: ' + JSON.stringify(r.held));
    assert.ok(r.held.every((n) => Number.isInteger(n) && n >= 0 && n <= 5));
    // not connected: the drift's stock is this client's, and her scoops lower it (the simulated snowball players of
    // an offline campus take from the drifts too, so at least what she packed left them)
    assert.ok(r.taken >= r.packed, 'taken from the drifts ' + r.taken + ', she packed ' + r.packed);
  } finally { h.restore(); }
});

test('while connected a campus character\'s scoops do not lower the drift: its stock is the server\'s', () => {
  const h = harness();
  try {
    const r = playClara(h, 55);
    assert.equal(r.held[0], 3);
    assert.ok(r.packed >= 1, 'she packed during the duel: ' + JSON.stringify(r.held));
    assert.equal(r.taken, 0, 'no drift of this client went lower than the server said');
    assert.equal(h.sent.filter((f) => f.t === 'snow_gather').length, 0, 'and nothing is asked of the server for her');
  } finally { h.restore(); }
});
