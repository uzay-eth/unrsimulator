// Client & shared unit tests for wave 3B CLASS mini-games (formulas, SVG safety, client protocol).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkSimMetrics, evaluateSim, isSafeSvgShape, parseViewBox,
} from '../../../shared/class-games.js';
import { createAcademicClient } from './client.js';

function makeFakeNet() {
  const listeners = new Map();
  const sent = [];
  return {
    url: 'ws://127.0.0.1:9151/ws',
    state: 'online',
    sent,
    players: new Map(),
    on(ev, cb) {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      listeners.get(ev).add(cb);
      return () => listeners.get(ev)?.delete(cb);
    },
    emit(ev, payload) {
      for (const cb of [...(listeners.get(ev) || [])]) cb(payload);
    },
    sendExt(obj) {
      sent.push(obj);
      return true;
    },
  };
}

test('SVG safety allow-list accepts clean shapes and blocks scripts, events, and external URLs', () => {
  assert.equal(isSafeSvgShape({ tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: '#0b1829' }), true);
  assert.equal(isSafeSvgShape({ tag: 'text', x: 100, y: 50, fill: '#fff', fontSize: 12, text: 'Crust' }), true);
  assert.equal(isSafeSvgShape({ tag: 'script', text: 'alert(1)' }), false);
  assert.equal(isSafeSvgShape({ tag: 'image', href: 'https://evil.example/x.png' }), false);
  assert.equal(isSafeSvgShape({ tag: 'rect', x: 0, y: 0, width: 10, height: 10, onclick: 'alert(1)' }), false);
  assert.equal(isSafeSvgShape({ tag: 'rect', x: 0, y: 0, width: 10, height: 10, fill: 'url(https://evil)' }), false);
  assert.equal(isSafeSvgShape({ tag: 'path', d: 'M 0 0 L 100 100 Z', stroke: '#f6e4aa' }), true);
  assert.equal(isSafeSvgShape({ tag: 'path', d: 'M 0 0 javascript:alert(1)' }), false);
  assert.deepEqual(parseViewBox('0 0 360 220'), { x: 0, y: 0, w: 360, h: 220 });
  assert.equal(parseViewBox('0 0 10 10'), null);
});

test('all shared simulation evaluators compute exact expected physics, econ, clinical, and binary math', () => {
  // Dilution: C1V1 = C2V2
  const dil = evaluateSim('dilution', { stock: 100, water: 400 }, { cStock: 1.0 });
  assert.equal(dil.values.totalVol, 500);
  assert.equal(dil.values.concentration, 0.2);
  assert.equal(checkSimMetrics(dil, { totalVol: { min: 495, max: 505 }, concentration: { min: 0.19, max: 0.21 } }).ok, true);

  // Market equilibrium: Qs = 10 + 2P, Qd = 110 - 3P -> 5P = 100 -> P = 20, Q = 50
  const eq = evaluateSim('equilibrium', { price: 20 }, { supplyIntercept: 10, supplySlope: 2, demandIntercept: 110, demandSlope: 3 });
  assert.equal(eq.values.qs, 50);
  assert.equal(eq.values.qd, 50);
  assert.equal(eq.values.gap, 0);
  assert.equal(eq.values.revenue, 1000);

  // Nursing IV drip rate: (500 mL * 20 gtt/mL) / 200 min = 50 gtt/min
  const drip = evaluateSim('dosage', { volumeMl: 500, minutes: 200 }, { mode: 'drip', dropFactor: 20 });
  assert.equal(drip.values.gttPerMin, 50);
  assert.equal(drip.values.mlPerHr, 150);

  // Ohm's law: V = 12 V, R = 240 Ω -> I = 50 mA, P = 0.6 W
  const ohm = evaluateSim('ohms', { voltage: 12, resistance: 240 });
  assert.equal(ohm.values.currentMa, 50);
  assert.equal(ohm.values.powerW, 0.6);

  // Binary: 00101010 = 42 (0x2A), 3 ones, odd parity
  const bin = evaluateSim('binary', { b7: 0, b6: 0, b5: 1, b4: 0, b3: 1, b2: 0, b1: 1, b0: 0 }, { bits: 8 });
  assert.equal(bin.values.decimal, 42);
  assert.equal(bin.values.ones, 3);
  assert.equal(bin.values.parity, 1);

  // Half-life decay: 2 half-lives -> 25% remaining, 75% decayed, ratio 3.0
  const dec = evaluateSim('decay', { elapsed: 200 }, { initial: 100, halfLife: 100 });
  assert.equal(dec.values.remaining, 25);
  assert.equal(dec.values.decayed, 75);
  assert.equal(dec.values.ratio, 3);

  // Stats: sigma=20, n=100 -> SE=2.0, MOE=3.92
  const st = evaluateSim('stats', { n: 100 }, { sigma: 20, z: 1.96 });
  assert.equal(st.values.se, 2);
  assert.equal(st.values.moe, 3.92);

  // Budget & linear
  const bud = evaluateSim('budget', { ops: 600, rsv: 400 }, { totalBudget: 1000, categories: [{ id: 'ops', label: 'Ops' }, { id: 'rsv', label: 'Reserve' }] });
  assert.equal(bud.values.spent, 1000);
  assert.equal(bud.values.remaining, 0);
  assert.equal(bud.values.pct_rsv, 40);

  const lin = evaluateSim('linear', { a: 3, b: 4 }, { metrics: [{ id: 'score', label: 'Score', bias: 10, weights: { a: 2, b: 5 }, decimals: 999 }] });
  assert.equal(lin.values.score, 36);
  assert.equal(checkSimMetrics({ metrics: [{ id: 'x', label: 'X', value: Number.NaN, display: 'NaN' }] }, { x: { min: 0, max: 10 } }).ok, false);
  assert.equal(checkSimMetrics({ metrics: [{ id: 'x', label: 'X', value: Number.POSITIVE_INFINITY, display: 'Inf' }] }, { x: { min: 0 } }).ok, false);
});

test('academic client handles classGames cfg, challenge/feedback events, and answer/cancel frames', () => {
  const net = makeFakeNet();
  const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  const client = createAcademicClient({ net, storage, useLocks: false });
  const events = [];
  client.on('challenge', (m) => events.push(['challenge', m.cid]));
  client.on('feedback', (m) => events.push(['feedback', m.correct]));

  net.emit('message', {
    t: 'year_cfg',
    on: true,
    classGames: true,
    lessonCourses: ['cse-1', 'geology-1', 'invalid-course'],
  });
  assert.equal(client.hasCourseGame('cse-1'), true);
  assert.equal(client.hasCourseGame('geology-1'), true);
  assert.equal(client.hasCourseGame('math-1'), false);
  assert.equal(client.config.lessonCourses.includes('invalid-course'), false);

  net.emit('message', { t: 'year_class_challenge', cid: 'deadbeef', courseId: 'cse-1', lesson: { steps: [] } });
  net.emit('message', { t: 'year_class_feedback', cid: 'deadbeef', correct: true });
  assert.deepEqual(events, [['challenge', 'deadbeef'], ['feedback', true]]);

  assert.equal(client.submitClassAnswer('deadbeef', 0, 2), true);
  assert.equal(client.cancelClass('deadbeef'), true);
  assert.deepEqual(net.sent.slice(-2), [
    { t: 'year_class_answer', cid: 'deadbeef', step: 0, answer: 2 },
    { t: 'year_class_cancel', cid: 'deadbeef' },
  ]);
  client.dispose();
});

test('lazy class-game loader drops pending challenge on sign-out, disconnect, cancellation, or snapshot clear while import is in flight', async () => {
  const { register } = await import('node:module');
  register(
    'data:text/javascript,' +
      encodeURIComponent(
        "export async function load(url, ctx, next) { if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }; return next(url, ctx); }",
      ),
  );
  const { createLazyClassGameLoader } = await import('./index.js');

  async function runScenario(transition) {
    const net = makeFakeNet();
    const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    const client = createAcademicClient({ net, storage, useLocks: false });
    net.emit('message', { t: 'year_cfg', on: true, classGames: true, lessonCourses: ['cse-1'] });
    net.emit('message', {
      t: 'year_state',
      holderKind: 'account',
      level: 6,
      totalXp: 500,
      department: 'cse',
      canStudy: true,
      needsDeclaration: false,
      activeClass: null,
      courses: {},
    });

    let resolveLoad = null;
    const opened = [];
    const loader = createLazyClassGameLoader({
      client,
      ui: { showToast() {} },
      load: () => new Promise((r) => { resolveLoad = r; }),
      mount: () => ({
        openChallenge: (ch) => opened.push(ch.cid),
        dispose() {},
      }),
    });

    // Server sends challenge BEFORE the matching year_state activeClass snapshot
    net.emit('message', { t: 'year_class_challenge', cid: 'c1', courseId: 'cse-1', lesson: { steps: [] } });
    assert.ok(resolveLoad, 'lazy import started on first challenge');

    transition(net);

    resolveLoad({});
    await new Promise((r) => setTimeout(r, 0));
    loader.dispose();
    client.dispose();
    return opened;
  }

  // 1. Challenge -> matching snapshot -> sign-out (guest reset / holderKind change) -> resolve import
  const onSignOut = await runScenario((net) => {
    net.emit('message', {
      t: 'year_state', holderKind: 'account', level: 6, totalXp: 500, department: 'cse',
      canStudy: true, needsDeclaration: false, activeClass: { mode: 'game', cid: 'c1', deptId: 'cse', courseId: 'cse-1' }, courses: {},
    });
    net.emit('message', {
      t: 'year_state', reason: 'signout', holderKind: 'guest', level: 1, totalXp: 0, department: null,
      canStudy: true, needsDeclaration: false, activeClass: null, courses: {},
    });
  });
  assert.deepEqual(onSignOut, [], 'sign-out while import is in flight must suppress pending modal');

  // 2. Challenge -> disconnect BEFORE snapshot arrives -> resolve import
  const onDisconnectBeforeSnap = await runScenario((net) => {
    net.emit('state', 'offline');
  });
  assert.deepEqual(onDisconnectBeforeSnap, [], 'disconnect before snapshot must suppress pending modal');

  // 3. Challenge -> matching snapshot -> disconnect -> resolve import
  const onDisconnectAfterSnap = await runScenario((net) => {
    net.emit('message', {
      t: 'year_state', holderKind: 'account', level: 6, totalXp: 500, department: 'cse',
      canStudy: true, needsDeclaration: false, activeClass: { mode: 'game', cid: 'c1', deptId: 'cse', courseId: 'cse-1' }, courses: {},
    });
    net.emit('state', 'offline');
  });
  assert.deepEqual(onDisconnectAfterSnap, [], 'disconnect after snapshot must suppress pending modal');

  // 4. Challenge -> matching snapshot -> later snapshot clears activeClass -> resolve import
  const onSnapClear = await runScenario((net) => {
    net.emit('message', {
      t: 'year_state', holderKind: 'account', level: 6, totalXp: 500, department: 'cse',
      canStudy: true, needsDeclaration: false, activeClass: { mode: 'game', cid: 'c1', deptId: 'cse', courseId: 'cse-1' }, courses: {},
    });
    net.emit('message', {
      t: 'year_state', holderKind: 'account', level: 6, totalXp: 500, department: 'cse',
      canStudy: true, needsDeclaration: false, activeClass: null, courses: {},
    });
  });
  assert.deepEqual(onSnapClear, [], 'snapshot removing activeClass must suppress pending modal');

  // 5. Challenge -> left_building cancellation -> resolve import
  const onCancel = await runScenario((net) => {
    net.emit('message', { t: 'year_class', state: 'cancelled', reason: 'left_building', cid: 'c1' });
  });
  assert.deepEqual(onCancel, [], 'left_building cancellation must suppress pending modal');

  // 6. Challenge -> stays active -> resolve import -> opens once
  const onActive = await runScenario((net) => {
    net.emit('message', {
      t: 'year_state', holderKind: 'account', level: 6, totalXp: 500, department: 'cse',
      canStudy: true, needsDeclaration: false, activeClass: { mode: 'game', cid: 'c1', deptId: 'cse', courseId: 'cse-1' }, courses: {},
    });
  });
  assert.deepEqual(onActive, ['c1'], 'still-active challenge opens cleanly once import resolves');
});
