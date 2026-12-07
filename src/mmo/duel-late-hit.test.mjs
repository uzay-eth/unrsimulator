// A hit seen late by a client that draws few frames (issue #155), on the client: the claim carries how long the
// ball had flown (only to a server that said it reads it), a slow frame tests each part of the ball's way against
// where the target was at that part's time, and the claims held back for the server's minimum flight are sent by a
// timer that arms itself again when it wakes early, and are dropped with the connection they were for.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { installSnowSocketHook } from '../snow/net.js';
import { createSnowSystem } from '../snow/system.js';
import { SNOW_LIMITS, hitClaimLateS } from '../../server/snow/protocol.js';

// ---- the whole system against a scripted server (the harness of src/snow/duel.test.mjs; `lateS`: the server's
// snow_cfg says it reads a claim's flight time) ----
function harness({ online = true, lateS = null } = {}) {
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
    emit('message', { t: 'snow_cfg', on: true, opt: false, carry: 0, maxCarry: 5, piles: [], ...(lateS ? { lateS } : {}) });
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

// a clock the test moves; every update is told the engine's own step (never more than 0.05 s) like the engine does
function withFakeClock(fn) {
  const orig = performance.now;
  let t = orig.call(performance);
  performance.now = () => t;
  try { return fn({ now: () => t, advance: (ms) => { t += ms; } }); } finally { performance.now = orig; }
}
// Throws straight ahead at Wren, who stands 10 m in front, with one update every `frameMs`. `before(frameNo, wren)`
// runs before each update. -> { thrown, hit } as [frame, clock ms, the frame's number] or undefined, and frames run
function throwAtWren(h, clock, frameMs, { before = null, frames = 400, stopAtHit = true } = {}) {
  const wren = { id: 7, name: 'Wren', hasPos: true, x: 140, y: 18, z: 517, heading: 0 };
  h.engine.net.players.set(7, wren);
  h.server({ t: 'snow_carry', n: 3 });
  const stamps = [];
  const push0 = h.sent.push.bind(h.sent);
  let frameNo = 0;
  h.sent.push = (f) => { stamps.push([f, clock.now(), frameNo]); return push0(f); };
  h.sys.update(0.05);
  assert.equal(h.S.throwNow(0.5, null), true);
  const find = (t) => stamps.find(([f]) => f.t === t);
  for (let i = 0; i < frames && !(stopAtHit && find('snow_hit')); i++) {
    frameNo++; clock.advance(frameMs);
    before?.(frameNo, wren);
    h.sys.update(Math.min(0.05, frameMs / 1000));
  }
  return { thrown: find('snow_throw'), hit: find('snow_hit'), wren };
}

test('a hit claim carries the ball\'s flight time to a server that reads it, and is the frame it always was to one that does not', () => {
  withFakeClock((clock) => {
    for (const lateS of [1.5, null]) {
      const h = harness({ lateS });
      try {
        const { thrown, hit } = throwAtWren(h, clock, 1000 / 60);
        assert.ok(thrown && hit, 'thrown and claimed');
        if (lateS) {
          assert.deepEqual(Object.keys(hit[0]), ['t', 'tid', 's', 'p', 'f']);
          const wallS = (hit[1] - thrown[1]) / 1000;
          assert.ok(Math.abs(hit[0].f - wallS) <= 0.06, `on a fast screen the flight time (${hit[0].f}) is the time since the throw (${wallS.toFixed(3)}), give or take the release step`);
          assert.equal(hit[0].f, Math.round(hit[0].f * 100) / 100, 'to a hundredth of a second');
        } else assert.deepEqual(Object.keys(hit[0]), ['t', 'tid', 's', 'p'], 'an older server refuses a key it does not know: it gets none');
      } finally { h.restore(); }
    }
    // a connection that drops forgets what its server said; the next one starts from its own snow_cfg
    const h = harness({ lateS: 1.5 });
    try {
      h.engine.net.state = 'offline'; h.emit('state', 'offline');
      h.engine.net.state = 'online'; h.emit('state', 'online');
      h.server({ t: 'snow_cfg', on: true, opt: false, carry: 0, maxCarry: 5, piles: [] }); // (an older server after a restart)
      const opt = h.sent.filter((f) => f.t === 'snow_opt').at(-1);
      h.server({ t: 'snow_opt', id: 10, on: true, seq: opt.seq });
      const { hit } = throwAtWren(h, clock, 1000 / 60);
      assert.ok(hit, 'claimed');
      assert.equal('f' in hit[0], false, 'no flight time to the new connection\'s older server');
    } finally { h.restore(); }
  });
});

test('at one or two frames a second the claim comes long after the ball met the target, and names the ball\'s real flight time', () => {
  withFakeClock((clock) => {
    const fast = (() => { const h = harness({ lateS: 1.5 }); try { return throwAtWren(h, clock, 1000 / 60).hit[0]; } finally { h.restore(); } })();
    for (const frameMs of [500, 1000]) {
      const h = harness({ lateS: 1.5 });
      try {
        const { thrown, hit } = throwAtWren(h, clock, frameMs);
        assert.ok(thrown && hit, frameMs + ' ms frames: thrown and claimed');
        const wallS = (hit[1] - thrown[1]) / 1000;
        assert.ok(Math.abs(hit[0].f - fast.f) <= 0.03, `${frameMs} ms frames: the flight time is the fast screen's (${hit[0].f} and ${fast.f})`);
        assert.ok(wallS - hit[0].f > 0.3, `${frameMs} ms frames: the claim leaves ${wallS.toFixed(2)} s after the throw for a flight of ${hit[0].f} s (the server's own window is 0.35 s)`);
        assert.ok(Math.hypot(hit[0].p[0] - fast.p[0], hit[0].p[1] - fast.p[1], hit[0].p[2] - fast.p[2]) < 0.4, 'and the same place');
      } finally { h.restore(); }
    }
  });
});

test('a slow frame tests the ball against where the target WAS at that part of the frame, not where it is at the frame\'s end', () => {
  withFakeClock((clock) => {
    const frameMs = 500;
    // where things stand when nobody moves: which update sees the hit, and how far into that update's time
    const still = (() => { const h = harness({ lateS: 1.5 }); try { return throwAtWren(h, clock, frameMs); } finally { h.restore(); } })();
    const hitFrame = still.hit[2];
    const wallS = (still.hit[1] - still.thrown[1]) / 1000;
    assert.ok(wallS - still.hit[0].f > 0.25, 'the ball meets the target early in that update\'s half second: ' + (wallS - still.hit[0].f).toFixed(2) + ' s before its end');

    // the target stood there when the ball came and is 2 m to the side at the end of the update: a hit
    let h = harness({ lateS: 1.5 });
    try {
      const { hit } = throwAtWren(h, clock, frameMs, { before: (n, wren) => { if (n === hitFrame) wren.x = 142; }, frames: hitFrame + 6 });
      assert.ok(hit, 'the target had not walked away yet when the ball came: a hit is claimed');
      assert.equal(hit[2], hitFrame);
      assert.ok(Math.abs(hit[0].f - still.hit[0].f) < 0.015, `at the same moment of the flight as when nobody moves (${hit[0].f} and ${still.hit[0].f}; a hundredth is rounding)`);
    } finally { h.restore(); }

    // the target was 4 m to the side when the ball came and stands on its path at the end of the update: no hit
    h = harness({ lateS: 1.5 });
    try {
      const { hit } = throwAtWren(h, clock, frameMs, { before: (n, wren) => { wren.x = n < hitFrame ? 144 : 140; }, frames: hitFrame + 6 });
      assert.equal(hit, undefined, 'the ball had passed before the target got there: nothing is claimed');
    } finally { h.restore(); }

    // a fast screen is as it was: there the target is tested where it stands
    h = harness({ lateS: 1.5 });
    try {
      const fastStill = (() => { const g = harness({ lateS: 1.5 }); try { return throwAtWren(g, clock, 1000 / 60); } finally { g.restore(); } })();
      const { hit } = throwAtWren(h, clock, 1000 / 60, { before: (n, wren) => { if (n === fastStill.hit[2]) wren.x = 142; }, frames: fastStill.hit[2] + 30 });
      assert.equal(hit, undefined, 'at 60 frames a second a target that has stepped 2 m aside is missed, as before');
    } finally { h.restore(); }
  });
});

// The claims held back for the server's 40 ms minimum flight (a point-blank hit in the update that released the
// ball) go out by a timer. The timers are the test's here.
function withTimers(clock, fn) {
  const realSet = globalThis.setTimeout, realClear = globalThis.clearTimeout;
  const timers = [];
  globalThis.setTimeout = (cb, ms = 0) => { const t = { cb, ms, due: clock.now() + ms, dead: false, mine: true }; timers.push(t); return t; };
  globalThis.clearTimeout = (t) => { if (t && t.mine) t.dead = true; else realClear(t); };
  try { return fn(timers); } finally { globalThis.setTimeout = realSet; globalThis.clearTimeout = realClear; }
}
// a point-blank throw at one frame a second, up to the update that releases the ball into the person in front
function pointBlank(h, clock) {
  h.engine.net.players.set(7, { id: 7, name: 'Wren', hasPos: true, x: 140, y: 18, z: 508, heading: 0 });
  h.server({ t: 'snow_carry', n: 3 });
  h.sys.update(0.05);
  assert.equal(h.S.throwNow(0.5, [0, 0.05, 1]), true);
  for (let i = 0; i < 40 && !h.sent.some((f) => f.t === 'snow_throw'); i++) { clock.advance(1000); h.sys.update(0.05); }
  assert.ok(h.sent.some((f) => f.t === 'snow_throw'), 'the ball left the hand');
  assert.equal(h.sent.some((f) => f.t === 'snow_hit'), false, 'the hit is not claimed in the throw\'s instant');
}

test('a held-back claim is sent by its timer as soon as it may be, also when the timer wakes a moment early', () => {
  withFakeClock((clock) => withTimers(clock, (timers) => {
    const h = harness({ lateS: 1.5 });
    try {
      pointBlank(h, clock);
      const thrownAt = clock.now();
      const first = timers.filter((t) => !t.dead && t.ms >= 40 && t.ms <= 80).at(-1);
      assert.ok(first, 'a timer is set for the claim: ' + JSON.stringify(timers.map((t) => t.ms)));
      // it wakes 3 ms early: nothing may go out yet, and it must not be left to the next drawn frame (a second away)
      clock.advance(first.ms - 3);
      const n0 = timers.length;
      first.cb();
      assert.equal(h.sent.some((f) => f.t === 'snow_hit'), false, 'not before the server\'s minimum flight');
      const again = timers.slice(n0).filter((t) => !t.dead);
      assert.equal(again.length, 1, 'one more timer for what is left of the wait');
      assert.ok(again[0].ms >= 1 && again[0].ms <= 10, 'a few ms: ' + again[0].ms);
      clock.advance(again[0].ms);
      again[0].cb();
      const hit = h.sent.find((f) => f.t === 'snow_hit');
      assert.ok(hit, 'sent by the second timer, with no update in between');
      assert.ok(clock.now() - thrownAt >= 40, `claimed ${clock.now() - thrownAt} ms after the throw`);
      assert.equal(timers.slice(n0 + 1).filter((t) => !t.dead && t.ms <= 80).length, 0, 'and no timer is left running for it');
    } finally { h.restore(); }
  }));
});

test('a held-back claim is dropped when its connection goes: the next connection is not sent a claim for a throw it never saw', () => {
  withFakeClock((clock) => withTimers(clock, (timers) => {
    const h = harness({ lateS: 1.5 });
    try {
      pointBlank(h, clock);
      const timer = timers.filter((t) => !t.dead && t.ms >= 40 && t.ms <= 80).at(-1);
      assert.ok(timer);
      h.engine.net.state = 'offline'; h.emit('state', 'offline');
      assert.equal(timer.dead, true, 'its timer is cleared');
      h.engine.net.state = 'online'; h.emit('state', 'online');
      h.server({ t: 'snow_cfg', on: true, opt: false, carry: 0, maxCarry: 5, piles: [], lateS: 1.5 });
      const opt = h.sent.filter((f) => f.t === 'snow_opt').at(-1);
      h.server({ t: 'snow_opt', id: 10, on: true, seq: opt.seq });
      clock.advance(200);
      timer.cb(); // (even if the old timer still fired)
      h.sys.update(0.05);
      assert.equal(h.sent.some((f) => f.t === 'snow_hit'), false, 'nothing is claimed on the new connection');
    } finally { h.restore(); }
  }));
});

test('a point-blank claim that leaves late (a long frame kept its timer waiting) names a moment the server reads: not the ball\'s own 25 ms, which is under the server\'s minimum', () => {
  withFakeClock((clock) => withTimers(clock, (timers) => {
    const h = harness({ lateS: 1.5 });
    try {
      pointBlank(h, clock);
      const timer = timers.filter((t) => !t.dead && t.ms >= 40 && t.ms <= 80).at(-1);
      assert.ok(timer);
      clock.advance(700); // the frame that drew the throw took this long; only then does the timer run
      timer.cb();
      const hit = h.sent.find((f) => f.t === 'snow_hit');
      assert.ok(hit, 'the claim went out');
      assert.ok(hit.f >= SNOW_LIMITS.minFlightS, 'flight time ' + hit.f + ' s is not under the minimum');
      assert.ok(hit.f <= 0.1, 'and it is the moment the claim was due, not a made-up later one: ' + hit.f);
      assert.ok(hitClaimLateS(hit.f, 0.7) > 0.5, 'the server checks it for that moment');
    } finally { h.restore(); }
  }));
});

test('a held-back claim is dropped by a fresh snow_cfg as well (a new connection this page was never told the old one\'s end of)', () => {
  withFakeClock((clock) => withTimers(clock, (timers) => {
    const h = harness({ lateS: 1.5 });
    try {
      pointBlank(h, clock);
      const timer = timers.filter((t) => !t.dead && t.ms >= 40 && t.ms <= 80).at(-1);
      assert.ok(timer);
      h.server({ t: 'snow_cfg', on: true, opt: true, carry: 2, maxCarry: 5, piles: [], lateS: 1.5 }); // no "offline" before it
      assert.equal(timer.dead, true, 'its timer is cleared');
      clock.advance(200);
      timer.cb(); // (even if the old timer still fired)
      h.sys.update(0.05);
      assert.equal(h.sent.some((f) => f.t === 'snow_hit'), false, 'nothing is claimed after the new snow_cfg');
    } finally { h.restore(); }
  }));
});

test('where the people in sight stood a frame ago is forgotten with the connection: an id of the new connection is not tested at the place its old owner had', () => {
  withFakeClock((clock) => {
    const frameMs = 500;
    const still = (() => { const h = harness({ lateS: 1.5 }); try { return throwAtWren(h, clock, frameMs); } finally { h.restore(); } })();
    const hitFrame = still.hit[2];
    const reconnect = (h) => {
      h.engine.net.state = 'offline'; h.emit('state', 'offline');
      h.engine.net.state = 'online'; h.emit('state', 'online');
      h.server({ t: 'snow_cfg', on: true, opt: true, carry: 2, maxCarry: 5, piles: [], lateS: 1.5 });
    };
    // The control: with no new connection, a target that stepped 1 m aside at the end of the slow frame is hit where
    // it was when the ball came (the frame-ago place is used).
    let h = harness({ lateS: 1.5 });
    try {
      const { hit } = throwAtWren(h, clock, frameMs, { before: (n, wren) => { if (n === hitFrame) wren.x = 141; }, frames: hitFrame + 4 });
      assert.ok(hit, 'the same connection: the target is tested where it was');
    } finally { h.restore(); }
    // The connection is new before that frame, and the id is now somebody 1 m beside the ball's way: no claim.
    h = harness({ lateS: 1.5 });
    try {
      const { hit } = throwAtWren(h, clock, frameMs, { before: (n, wren) => { if (n === hitFrame) { reconnect(h); wren.x = 141; } }, frames: hitFrame + 4 });
      assert.equal(hit, undefined, 'the new connection\'s person is tested where they stand, and the ball passes 1 m beside them');
    } finally { h.restore(); }
  });
});
