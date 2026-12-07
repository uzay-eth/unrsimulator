// Unit tests for Wave 3 redesigned snowball throw (VITE_THROW2=1):
//   - switch defaults off and honors ?throw2=1 / ?throw2=0
//   - exact analytical low-arc solver lands dead-center on target for both snap lob and full fastball
//   - every velocity stays strictly inside server SNOW_LIMITS (validSnowThrow passes, zero new cheat paths)
//   - fastball timing never overshoots or drifts off target; reduces flight time cleanly
//   - cursor target magnet prioritizes active duel opponent cleanly over nearby crowd walkers
//   - WYSIWYG arc tracer stops on solid walls/buildings instead of lying through obstacles
//   - desktop left-click capture NEVER triggers when free-walking unarmed, with modals open, or with Throw2 off
//   - live system integration: ?throw2=1 direct-point throw hits target, preserves #155 slow-client late-hit flight time
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  THROW2_BUILD,
  THROW2_CONSTS,
  isThrow2Enabled,
  holdTimeToFastball,
  desiredThrow2Speed,
  solveThrow2Velocity,
  pickCursorTarget,
  raymarchAimPoint,
  traceThrow2Arc,
  filterSubtleArcPoints,
  shouldCaptureDesktopLeftThrow,
} from './throw2.js';
import { installSnowSocketHook } from './net.js';
import { createSnowSystem } from './system.js';
import { SNOW_LIMITS, evalSnowArc, validSnowThrow, validSnowHit } from '../../server/snow/protocol.js';

test('throw2 switch: defaults off unless VITE_THROW2=1, honors ?throw2=1 and ?throw2=0', () => {
  assert.equal(typeof THROW2_BUILD, 'boolean');
  assert.equal(isThrow2Enabled(new URLSearchParams('throw2=1')), true);
  assert.equal(isThrow2Enabled(new URLSearchParams('throw2=0')), false);
  assert.equal(isThrow2Enabled(new URLSearchParams('')), THROW2_BUILD);
});

test('throw2 fastball curve: quick tap stays at 0, holding ramps smoothly to 1 and holds steady', () => {
  assert.equal(holdTimeToFastball(0), 0);
  assert.equal(holdTimeToFastball(0.10), 0);
  assert.equal(holdTimeToFastball(THROW2_CONSTS.fastballDelayS), 0);
  const mid = holdTimeToFastball((THROW2_CONSTS.fastballDelayS + THROW2_CONSTS.fastballFullS) * 0.5);
  assert.ok(mid > 0.45 && mid < 0.55, `expected midpoint ~0.5, got ${mid}`);
  assert.equal(holdTimeToFastball(THROW2_CONSTS.fastballFullS), 1);
  assert.equal(holdTimeToFastball(4.0), 1, 'holding longer must hold cleanly at 1 with zero penalty');
});

test('throw2 solver: lands dead-center on target across distances & elevations, and fastball arrives sooner', () => {
  const origin = [10, 1.38, 20];
  const cases = [
    [16, 1.2, 20],       // 6 m flat
    [22, 1.2, 20],       // 12 m flat
    [30, 1.8, 26],       // ~21 m slight uphill
    [10, 0.2, 48],       // 28 m downhill
    [10, 1.2, 52],       // 32 m long range
  ];

  for (const target of cases) {
    const snap = solveThrow2Velocity(origin, target, 0);
    const fast = solveThrow2Velocity(origin, target, 1);

    // Both must be 100% server-legal under validSnowThrow
    assert.ok(validSnowThrow({ t: 'snow_throw', s: 1, o: origin, v: snap.velocity }), `snap illegal for ${target}`);
    assert.ok(validSnowThrow({ t: 'snow_throw', s: 2, o: origin, v: fast.velocity }), `fast illegal for ${target}`);

    // Both must pass through exact target point at flightT (within 2 cm)
    const pSnap = evalSnowArc(origin, snap.velocity, snap.flightT, SNOW_LIMITS.gravity);
    const pFast = evalSnowArc(origin, fast.velocity, fast.flightT, SNOW_LIMITS.gravity);
    const errSnap = Math.hypot(pSnap[0] - target[0], pSnap[1] - target[1], pSnap[2] - target[2]);
    const errFast = Math.hypot(pFast[0] - target[0], pFast[1] - target[1], pFast[2] - target[2]);
    assert.ok(errSnap < 0.02, `snap missed ${target} by ${errSnap.toFixed(4)} m`);
    assert.ok(errFast < 0.02, `fast missed ${target} by ${errFast.toFixed(4)} m`);

    // Fastball arrives strictly sooner with flatter arc
    assert.ok(fast.flightT < snap.flightT, `expected fastball (${fast.flightT.toFixed(3)}s) faster than snap (${snap.flightT.toFixed(3)}s)`);
    assert.ok(fast.velocity[1] < snap.velocity[1] + 0.01, 'fastball arc should be flatter than snap lob');
  }
});

test('throw2 solver: extreme close and over-range targets still stay strictly within SNOW_LIMITS', () => {
  const origin = [0, 1.38, 0];
  const extremes = [
    [0, 1.38, 0.01],     // degenerate same spot
    [0, 14.0, 3.0],      // steep vertical cliff
    [0, -10.0, 2.0],     // steep downward cliff
    [0, 6.0, 60.0],      // beyond max physical ballistic range
  ];
  for (const target of extremes) {
    const res = solveThrow2Velocity(origin, target, 1);
    const valid = validSnowThrow({ t: 'snow_throw', s: 1, o: origin, v: res.velocity });
    assert.ok(valid, `extreme target ${target} produced illegal velocity ${res.velocity}`);
    assert.ok(desiredThrow2Speed(60, 6, 1) <= SNOW_LIMITS.maxSpeed);
  }
});

test('throw2 target magnet: prioritizes active duel opponent over nearby crowd walkers', () => {
  const projected = [
    { id: 'crowd:1', key: 'crowd:1', kind: 'ambient', x: 0, y: 1.2, z: -10, name: 'Campus Student', sx: 642, sy: 360, dist: 10 },
    { id: 'npc:Clara', key: 'npc:Clara', kind: 'talkable', x: 0.4, y: 1.2, z: -10.5, name: 'Clara', sx: 654, sy: 362, dist: 10.5 },
  ];
  // Without duel: closer screen walker wins
  const plain = pickCursorTarget(644, 360, projected, { radiusPx: 44, duelOpponentKey: null });
  assert.equal(plain?.key, 'crowd:1');
  assert.equal(plain?.isDuelOpponent, false);

  // During duel against Clara: Clara wins cleanly even when walker is 8 px closer to cursor
  const duel = pickCursorTarget(644, 360, projected, { radiusPx: 44, duelOpponentKey: 'npc:Clara' });
  assert.equal(duel?.key, 'npc:Clara');
  assert.equal(duel?.isDuelOpponent, true);

  // Out of maxAimDist (>34 m) is ignored
  const far = pickCursorTarget(644, 360, [{ ...projected[1], dist: 42 }], { radiusPx: 44, duelOpponentKey: 'npc:Clara' });
  assert.equal(far, null);
});

test('throw2 WYSIWYG arc tracer: stops on target chest when clear, and stops on building wall when blocked', () => {
  const origin = [0, 1.38, 0];
  const clara = { id: 'npc:Clara', key: 'npc:Clara', kind: 'talkable', x: 0, y: 1.18, z: -12, feetY: 0, hitRadius: 0.65, hitHeight: 1.85, name: 'Clara' };
  const solved = solveThrow2Velocity(origin, [clara.x, clara.y, clara.z], 0.5);

  // Clear line of sight -> hits Clara
  const clearArc = traceThrow2Arc(origin, solved.velocity, {
    heightAt: () => 0,
    solidAt: () => false,
    targets: [clara],
    forts: [],
  });
  assert.equal(clearArc.hitKind, 'target');
  assert.equal(clearArc.hitTarget?.key, 'npc:Clara');
  assert.equal(clearArc.points.length, THROW2_CONSTS.arcDotCount);

  // Building wall at z in [-6.5, -5.5] blocks the parabola -> arc stops on wall, NOT on Clara!
  const blockedArc = traceThrow2Arc(origin, solved.velocity, {
    heightAt: () => 0,
    solidAt: (x, y, z) => Math.abs(x) < 4 && z <= -5.5 && z >= -6.5 && y <= 8,
    targets: [clara],
    forts: [],
  });
  assert.equal(blockedArc.hitKind, 'wall');
  assert.equal(blockedArc.hitTarget, null);
  assert.ok(blockedArc.landing[2] >= -6.0 && blockedArc.landing[2] <= -5.3, `expected wall impact near z=-5.5, got ${blockedArc.landing[2]}`);
});

test('throw2 raymarchAimPoint: hits terrain cleanly and clamps to maxAimDist', () => {
  const p = { x: 0, y: 0, z: 0 };
  const hit = raymarchAimPoint([0, 3, 5], [0, -0.2, -0.98], p, {
    heightAt: () => 0,
    solidAt: () => false,
    maxDist: 34,
  });
  assert.equal(hit.kind, 'ground');
  assert.ok(Math.hypot(hit.point[0], hit.point[2]) <= 34.01);
  assert.ok(Math.abs(hit.point[1] - 0.05) < 0.02);

  // Sky ray clamps to maxDist at shoulder height
  const sky = raymarchAimPoint([0, 2, 0], [0, 0.5, -0.866], p, {
    heightAt: () => 0,
    solidAt: () => false,
    maxDist: 34,
  });
  assert.equal(sky.kind, 'air');
  assert.ok(Math.abs(Math.hypot(sky.point[0], sky.point[2]) - 34) < 0.1);
});

test('throw2 desktop left-click capture policy: free walking NEVER throws; duel or armed captures left canvas click only', () => {
  const base = {
    throw2: true,
    playing: true,
    optIn: true,
    seasonActive: true,
    onWalk: true,
    carryCount: 3,
    duelRunning: false,
    desktopArmed: false,
    modalOrWindowOpen: false,
    isCanvasTarget: true,
    button: 0,
    pointerType: 'mouse',
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    cooldownReady: true,
    throwing: false,
  };
  // Unarmed free-walk NEVER captures left-click (walk & pick person stay untouched)
  assert.equal(shouldCaptureDesktopLeftThrow(base), false);
  // Active duel captures left canvas click
  assert.equal(shouldCaptureDesktopLeftThrow({ ...base, duelRunning: true }), true);
  // Desktop armed stance captures left canvas click
  assert.equal(shouldCaptureDesktopLeftThrow({ ...base, desktopArmed: true }), true);
  // Switch off NEVER captures
  assert.equal(shouldCaptureDesktopLeftThrow({ ...base, throw2: false, duelRunning: true }), false);
  // Right-click (orbit camera / person menu) NEVER captured
  assert.equal(shouldCaptureDesktopLeftThrow({ ...base, duelRunning: true, button: 2 }), false);
  // Touch, stylus pen, and mobile NEVER captured (phone/tablet canvas tap never throws!)
  assert.equal(shouldCaptureDesktopLeftThrow({ ...base, duelRunning: true, pointerType: 'touch' }), false);
  assert.equal(shouldCaptureDesktopLeftThrow({ ...base, duelRunning: true, pointerType: 'pen' }), false);
  assert.equal(shouldCaptureDesktopLeftThrow({ ...base, duelRunning: true, isMobile: true }), false);
  // UI button click (non-canvas target, e.g. Leave duel) NEVER captured
  assert.equal(shouldCaptureDesktopLeftThrow({ ...base, duelRunning: true, isCanvasTarget: false }), false);
  // Ctrl+click, empty hands, modal open, or broom NEVER captured
  assert.equal(shouldCaptureDesktopLeftThrow({ ...base, duelRunning: true, ctrlKey: true }), false);
  assert.equal(shouldCaptureDesktopLeftThrow({ ...base, duelRunning: true, carryCount: 0 }), false);
  assert.equal(shouldCaptureDesktopLeftThrow({ ...base, duelRunning: true, modalOrWindowOpen: true }), false);
  assert.equal(shouldCaptureDesktopLeftThrow({ ...base, duelRunning: true, onWalk: false }), false);
});

function makeThrow2Env(query = 'snowmonth=12&throw2=1', { online = false } = {}) {
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevWS = globalThis.WebSocket;
  const winListeners = new Map();
  const netListeners = new Map();
  const canvasTarget = { id: 'canvas' };
  const add = (ev, fn) => {
    if (!winListeners.has(ev)) winListeners.set(ev, new Set());
    winListeners.get(ev).add(fn);
  };
  const rem = (ev, fn) => winListeners.get(ev)?.delete(fn);
  const fire = (ev, payload) => {
    for (const fn of [...(winListeners.get(ev) || [])]) fn(payload);
  };
  const emitNet = (ev, payload) => {
    for (const fn of [...(netListeners.get(ev) || [])]) fn(payload);
  };

  globalThis.window = {
    innerWidth: 1280,
    innerHeight: 720,
    addEventListener: add,
    removeEventListener: rem,
  };
  globalThis.document = {
    activeElement: null,
    querySelector: () => null,
  };

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1280 / 720, 0.1, 500);
  camera.position.set(0, 2.8, 5);
  camera.lookAt(0, 1.3, -12);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);

  const avatarObj = new THREE.Group();
  scene.add(avatarObj);

  const clara = new THREE.Group();
  clara.name = 'npc:talkable:clara';
  clara.userData = { npcName: 'Clara', npcId: 'clara' };
  clara.position.set(0, 0, -11);
  scene.add(clara);

  const remotePlayers = new Map();
  const sent = [];
  let wsUrl = null;
  if (online) {
    remotePlayers.set(99, { id: 99, hasPos: true, x: 0, y: 0, z: -11, heading: 0, name: 'Opponent' });
    wsUrl = 'ws://test-throw2-' + Math.random().toString(36).slice(2) + '.local/ws';
    class FakeWS {
      constructor(url) { this.url = url; this.readyState = 1; this.bufferedAmount = 0; }
      addEventListener() {}
      send(str) { sent.push(JSON.parse(str)); }
    }
    globalThis.WebSocket = FakeWS;
    installSnowSocketHook();
    // Create tracked socket so createSnowNet finds it via socketsByUrl.get(wsUrl)
    new globalThis.WebSocket(wsUrl);
  }

  const fakeEngine = {
    playing: true,
    params: new URLSearchParams(query),
    scene,
    camera,
    renderer: { domElement: canvasTarget },
    events: new EventTarget(),
    player: { x: 0, y: 0, z: 0, heading: Math.PI / 2, speed: 0, mode: 'walk' },
    avatar: { object: avatarObj },
    _netUrl: wsUrl,
    net: online ? {
      selfId: 1,
      state: 'online',
      players: remotePlayers,
      on(ev, fn) {
        if (!netListeners.has(ev)) netListeners.set(ev, new Set());
        netListeners.get(ev).add(fn);
        return () => netListeners.get(ev)?.delete(fn);
      },
    } : null,
    collision: { solidAt: () => false },
    atmosphere: { getState: () => ({ weather: { code: 0 } }) },
    ctx: {
      THREE,
      scene,
      camera,
      quality: 'low',
      heightAt: () => 0,
      normalAt: () => new THREE.Vector3(0, 1, 0),
      renoNow: () => new Date('2026-12-03T18:00:00Z'),
      events: new EventTarget(),
    },
  };
  const fakeApi = {
    isMobile: false,
    deferYearBanner: () => false,
    getYearMonth: () => null,
  };

  const sys = createSnowSystem(fakeEngine, fakeApi);
  const server = (m) => emitNet('message', m);
  if (online) {
    server({ t: 'snow_cfg', on: true, opt: false, carry: 3, maxCarry: 5, piles: [], lateS: 1.5 });
    const opt = sent.find((f) => f.t === 'snow_opt');
    if (opt) server({ t: 'snow_opt', id: 1, on: true, seq: opt.seq });
    server({ t: 'snow_carry', n: 3 });
    sent.length = 0;
  }

  const restore = () => {
    sys.dispose();
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
    globalThis.WebSocket = prevWS;
  };
  return { sys, fire, canvasTarget, scene, camera, clara, sent, server, restore };
}

test('throw2 integration: unarmed canvas left-click never throws; duel left-click locks Clara, Esc cancels, release hits in 70ms', () => {
  const env = makeThrow2Env('snowmonth=12&throw2=1');
  try {
    const { sys, fire, canvasTarget, camera, clara } = env;
    assert.equal(sys.api.throw2, true);

    // Project Clara's chest to screen coords
    const v = new THREE.Vector3(clara.position.x, 1.18, clara.position.z).project(camera);
    const sx = (v.x * 0.5 + 0.5) * 1280;
    const sy = (-v.y * 0.5 + 0.5) * 720;

    // Start duel with Clara (3 start snowballs) and finish countdown
    const handle = sys.api.startDuel({ opponentId: 'npc:Clara', opponentName: 'Clara', firstTo: 3, seconds: 60 });
    assert.ok(handle);
    // Advance past 3 s countdown on a monotonic clock
    const origNow = performance.now;
    let t = origNow.call(performance) - 20000;
    performance.now = () => t;
    try {
      const step = (n, dt = 0.05) => { for (let i = 0; i < n; i++) { t += dt * 1000; sys.update(dt); } };
      // During countdown: left-click must NOT capture
      let stopped = false;
      fire('pointerdown', { target: canvasTarget, button: 0, pointerId: 1, pointerType: 'mouse', clientX: sx, clientY: sy, preventDefault() {}, stopImmediatePropagation() { stopped = true; } });
      assert.equal(stopped, false, 'countdown left-click must not start throw');
      assert.equal(sys.api.getState().aiming, false);

      // Finish 3 s countdown
      step(70, 0.05);
      assert.equal(handle.countdown, 0);

      // Left-click press on Clara -> captures & locks Clara as duel target
      stopped = false;
      fire('pointerdown', { target: canvasTarget, button: 0, pointerId: 2, pointerType: 'mouse', clientX: sx, clientY: sy, preventDefault() {}, stopImmediatePropagation() { stopped = true; } });
      assert.equal(stopped, true, 'active duel left-click on canvas must start Throw2 aim');
      step(4, 0.05);
      const stAim = sys.api.getState();
      assert.equal(stAim.aiming, true);
      assert.equal(stAim.aimState, 'duel');
      assert.equal(stAim.aimTargetName, 'Clara');

      // Esc cancels cleanly with preventDefault and zero snowballs spent
      let escPrevented = false;
      fire('keydown', { code: 'Escape', ctrlKey: false, metaKey: false, altKey: false, repeat: false, preventDefault() { escPrevented = true; } });
      assert.equal(escPrevented, true);
      assert.equal(sys.api.getState().aiming, false);
      assert.equal(sys.api.carryCount, 3);

      // Left-click aim again & release -> snappy 70 ms throw lands on Clara and scores 1-0!
      fire('pointerdown', { target: canvasTarget, button: 0, pointerId: 3, pointerType: 'mouse', clientX: sx, clientY: sy, preventDefault() {}, stopImmediatePropagation() {} });
      step(6, 0.05); // 0.30 s hold -> partial fastball
      fire('pointerup', { type: 'pointerup', target: canvasTarget, button: 0, pointerId: 3, pointerType: 'mouse', clientX: sx, clientY: sy, preventDefault() {}, stopImmediatePropagation() {} });
      assert.equal(sys.api.getState().throwing, true);
      // 0.10 s later (past 70 ms releaseAtS), ball has left the hand!
      step(2, 0.05);
      assert.equal(sys.api.carryCount, 2, 'ball should leave hand within 100 ms (70 ms release)');
      // Simulate flight (~1 s) until it hits Clara
      step(25, 0.05);
      assert.equal(handle.score.self, 1, 'direct-point throw aimed at Clara must hit and score 1');
    } finally {
      performance.now = origNow;
    }
  } finally {
    env.restore();
  }
});

test('throw2 integration: armed toggle + Esc disarm + auto-disarm on last snowball + switch-off stays v1', () => {
  const offEnv = makeThrow2Env('snowmonth=12&throw2=0');
  try {
    assert.equal(offEnv.sys.api.throw2, false);
    assert.equal(offEnv.sys.api.toggleArmed(), false);
  } finally {
    offEnv.restore();
  }

  const onEnv = makeThrow2Env('snowmonth=12&throw2=1', { online: true });
  try {
    const { sys, fire, canvasTarget, server } = onEnv;
    // Unarmed free-walk canvas click NEVER captures
    let stopped = false;
    fire('pointerdown', { target: canvasTarget, button: 0, pointerId: 1, pointerType: 'mouse', clientX: 640, clientY: 360, preventDefault() {}, stopImmediatePropagation() { stopped = true; } });
    assert.equal(stopped, false);

    // Toggle armed on -> Esc disarms cleanly with preventDefault
    assert.equal(sys.api.toggleArmed(), true);
    assert.equal(sys.api.armed, true);
    let escPrevented = false;
    fire('keydown', { code: 'Escape', ctrlKey: false, metaKey: false, altKey: false, repeat: false, preventDefault() { escPrevented = true; } });
    assert.equal(escPrevented, true);
    assert.equal(sys.api.armed, false);

    // With 1 snowball left, throwing while armed auto-disarms desktopThrowArmed
    server({ t: 'snow_carry', n: 1 });
    assert.equal(sys.api.carryCount, 1);
    assert.equal(sys.api.toggleArmed(), true);
    assert.equal(sys.api.armed, true);
    const origNow = performance.now;
    let t = origNow.call(performance) - 20000;
    performance.now = () => t;
    try {
      stopped = false;
      fire('pointerdown', { target: canvasTarget, button: 0, pointerId: 2, pointerType: 'mouse', clientX: 640, clientY: 360, preventDefault() {}, stopImmediatePropagation() { stopped = true; } });
      assert.equal(stopped, true, 'armed left-click on canvas captures throw');
      t += 150; sys.update(0.05);
      fire('pointerup', { type: 'pointerup', target: canvasTarget, button: 0, pointerId: 2, pointerType: 'mouse', clientX: 640, clientY: 360, preventDefault() {}, stopImmediatePropagation() {} });
      t += 50; sys.update(0.05);
      t += 50; sys.update(0.05);
      assert.equal(sys.api.carryCount, 0);
      assert.equal(sys.api.armed, false, 'throwing last snowball must auto-disarm desktop armed mode');
    } finally {
      performance.now = origNow;
    }
  } finally {
    onEnv.restore();
  }
});

test('throw2 integration: online slow-client throw sends validSnowThrow, preserves #155 flight time f, and credits hit only on server echo', () => {
  const env = makeThrow2Env('snowmonth=12&throw2=1', { online: true });
  try {
    const { sys, fire, camera, sent, server } = env;
    // Target online player 99 at (0, 0, -11)
    const v = new THREE.Vector3(0, 1.18, -11).project(camera);
    const sx = (v.x * 0.5 + 0.5) * 1280;
    const sy = (-v.y * 0.5 + 0.5) * 720;
    sys.api.setCursor(sx, sy);

    const origNow = performance.now;
    let t = origNow.call(performance) - 20000;
    performance.now = () => t;
    try {
      // Aim via F key and release
      fire('keydown', { code: 'KeyF', ctrlKey: false, metaKey: false, altKey: false, repeat: false, preventDefault() {} });
      t += 200; sys.update(0.05);
      fire('keyup', { code: 'KeyF', preventDefault() {} });
      // Release happens at 70 ms; step with slow 250 ms frames (like #155 slow client)
      for (let i = 0; i < 6; i++) {
        t += 250;
        sys.update(0.05);
      }
      const throwMsg = sent.find((m) => m.t === 'snow_throw');
      assert.ok(throwMsg, 'must send snow_throw to server');
      assert.ok(validSnowThrow(throwMsg), 'snow_throw velocity/origin must pass strict server validator');

      const hitMsg = sent.find((m) => m.t === 'snow_hit');
      assert.ok(hitMsg, 'slow-client Throw2 shot aimed at opponent 99 must claim snow_hit');
      assert.ok(validSnowHit(hitMsg), 'snow_hit must pass strict server validator');
      assert.equal(hitMsg.tid, 99);
      assert.ok(typeof hitMsg.f === 'number' && hitMsg.f >= SNOW_LIMITS.minFlightS, `expected #155 flight time f >= 0.04, got ${hitMsg.f}`);
      // Must NOT credit local tally before authoritative onServerHit arrives!
      assert.equal(sys.api.getState().tally.hits, 0, 'online hit must wait for authoritative server snow_hit');

      // Now server broadcasts authoritative hit -> honest feedback + tally credit fire!
      server({ t: 'snow_hit', from: 1, tid: 99, s: hitMsg.s, p: [0, 1.18, -11] });
      assert.equal(sys.api.getState().tally.hits, 1, 'authoritative server snow_hit must credit tally');
    } finally {
      performance.now = origNow;
    }
  } finally {
    env.restore();
  }
});

test('throw2 filterSubtleArcPoints: keeps inline & angled open-center rings 100% clear of arc dots', () => {
  const origin = [0.28, 1.55, -0.2];
  const clara = { id: 'npc:Clara', key: 'npc:Clara', kind: 'talkable', x: 0, y: 1.18, z: -9.5, feetY: 0, hitRadius: 0.65, hitHeight: 1.85, name: 'Clara' };
  const solved = solveThrow2Velocity(origin, [clara.x, clara.y, clara.z], 0.5);
  const arc = traceThrow2Arc(origin, solved.velocity, {
    heightAt: () => 0,
    solidAt: () => false,
    targets: [clara],
    forts: [],
  });
  assert.equal(arc.points.length, THROW2_CONSTS.arcDotCount);

  // Unlocked free aim keeps every arc dot so ground/wall landing stays readable
  assert.equal(filterSubtleArcPoints(arc.points, { locked: false }).length, THROW2_CONSTS.arcDotCount);

  const projectWith = (cam, W = 1440, H = 900) => (x, y, z) => {
    const v = new THREE.Vector3(x, y, z).project(cam);
    if (v.z < -1 || v.z > 1) return null;
    return [(v.x * 0.5 + 0.5) * W, (-v.y * 0.5 + 0.5) * H];
  };

  // Case 1: Camera DEAD IN LINE behind player looking straight at Clara
  const inlineCam = new THREE.PerspectiveCamera(60, 1440 / 900, 0.1, 500);
  inlineCam.position.set(0, 2.55, 5.4);
  inlineCam.lookAt(0, 1.3, -9.5);
  inlineCam.updateProjectionMatrix();
  inlineCam.updateMatrixWorld(true);
  const projInline = projectWith(inlineCam, 1440, 900);
  const claraInline = projInline(clara.x, clara.y, clara.z);
  const inlinePts = filterSubtleArcPoints(arc.points, {
    locked: true,
    targetPos: clara,
    minTargetDistM: 1.8,
    excludeScreen: { x: claraInline[0], y: claraInline[1], rx: 42, ry: 44 },
    project: projInline,
  });
  assert.ok(inlinePts.length < THROW2_CONSTS.arcDotCount, 'inline locked arc must be trimmed');
  for (const pt of inlinePts) {
    assert.ok(Math.hypot(pt[0] - clara.x, pt[2] - clara.z) >= 1.8, 'dot must stay >= 1.8 m from Clara');
    const pr = projInline(pt[0], pt[1], pt[2]);
    const nx = (pr[0] - claraInline[0]) / 42;
    const ny = (pr[1] - claraInline[1]) / 44;
    assert.ok(nx * nx + ny * ny >= 1, `inline arc dot landed inside Clara's open-center ring: ${pr}`);
  }

  // Case 2: Slight over-the-shoulder / angled duel camera -> short faint leading curve survives cleanly outside ring
  const angledCam = new THREE.PerspectiveCamera(60, 1440 / 900, 0.1, 500);
  angledCam.position.set(-2.2, 2.55, 4.8);
  angledCam.lookAt(0, 1.3, -9.5);
  angledCam.updateProjectionMatrix();
  angledCam.updateMatrixWorld(true);
  const projAngled = projectWith(angledCam, 1440, 900);
  const claraAngled = projAngled(clara.x, clara.y, clara.z);
  const angledPts = filterSubtleArcPoints(arc.points, {
    locked: true,
    targetPos: clara,
    minTargetDistM: 1.8,
    excludeScreen: { x: claraAngled[0], y: claraAngled[1], rx: 42, ry: 44 },
    project: projAngled,
  });
  assert.ok(angledPts.length >= 4 && angledPts.length < THROW2_CONSTS.arcDotCount, `expected short visible curve, got ${angledPts.length}`);
  for (const pt of angledPts) {
    const pr = projAngled(pt[0], pt[1], pt[2]);
    const nx = (pr[0] - claraAngled[0]) / 42;
    const ny = (pr[1] - claraAngled[1]) / 44;
    assert.ok(nx * nx + ny * ny >= 1, `angled arc dot landed inside Clara's open-center ring: ${pr}`);
  }
});

test('throw2 visual polish: inline locked aim keeps Clara open-center ring clear of arc dots, ground marker on, chest beacon off', () => {
  const env = makeThrow2Env('snowmonth=12&throw2=1');
  try {
    const { sys, fire, canvasTarget, scene, camera, clara } = env;
    const v = new THREE.Vector3(clara.position.x, 1.18, clara.position.z).project(camera);
    const sx = (v.x * 0.5 + 0.5) * 1280;
    const sy = (-v.y * 0.5 + 0.5) * 720;

    const handle = sys.api.startDuel({ opponentId: 'npc:Clara', opponentName: 'Clara', firstTo: 3, seconds: 60 });
    const origNow = performance.now;
    let t = origNow.call(performance) - 20000;
    performance.now = () => t;
    try {
      for (let i = 0; i < 70; i++) { t += 50; sys.update(0.05); }
      assert.equal(handle.countdown, 0);
      fire('pointerdown', { target: canvasTarget, button: 0, pointerId: 9, pointerType: 'mouse', clientX: sx, clientY: sy, preventDefault() {}, stopImmediatePropagation() {} });
      for (let i = 0; i < 5; i++) { t += 50; sys.update(0.05); }
      const st = sys.api.getState();
      assert.equal(st.aimState, 'duel');
      // Ground marker stays on, chest beacon stays off, subtle arc has no dark rim & zero dots inside open-center ring!
      assert.ok(st.vfxCounts.arc < THROW2_CONSTS.arcDotCount, `expected trimmed short arc, got ${st.vfxCounts.arc}`);
      assert.equal(st.vfxCounts.mark, 1, 'ground landing marker must stay visible under locked target');
      assert.equal(st.vfxCounts.beacon, 0, 'chest beacon must stay off so Clara is unobstructed inside open-center reticle');

      const arcMesh = scene.getObjectByName('snow:aim-arc');
      const arcRim = scene.getObjectByName('snow:aim-arc-rim');
      assert.ok(arcMesh, 'snow:aim-arc mesh must exist');
      assert.ok(arcMesh.material.opacity <= 0.6, `subtle arc opacity must stay faint (<=0.6), got ${arcMesh.material.opacity}`);
      assert.ok((arcRim?.material?.opacity ?? 0) <= 0.2, `subtle arc rim opacity must stay soft (<=0.2), got ${arcRim?.material?.opacity}`);
      const mat = new THREE.Matrix4();
      const pos = new THREE.Vector3();
      for (let i = 0; i < arcMesh.count; i++) {
        arcMesh.getMatrixAt(i, mat);
        pos.setFromMatrixPosition(mat);
        assert.ok(Math.hypot(pos.x - clara.position.x, pos.z - clara.position.z) >= 1.8 - 1e-6);
        const pr = pos.clone().project(camera);
        const px = (pr.x * 0.5 + 0.5) * 1280;
        const py = (-pr.y * 0.5 + 0.5) * 720;
        const nx = (px - sx) / 38;
        const ny = (py - sy) / 38;
        assert.ok(nx * nx + ny * ny >= 1, `arc dot ${i} projected inside Clara's open-center ring`);
      }
    } finally {
      performance.now = origNow;
    }
  } finally {
    env.restore();
  }
});
