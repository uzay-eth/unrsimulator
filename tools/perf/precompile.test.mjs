// docs/fix/C: Engine.precompile() (src/engine/engine.js) and the post chain's precompile (src/real/light/post.js)
// against a stub renderer and a stub WebGL context: normal start, context lost before, lost during, lost then restored,
// a reset without a lost event, the cap expiring. In each: how long precompile() takes, no timer left running, every
// temporary render target disposed, the context-lost listener taken off the canvas again, the render target that was
// set before put back, nothing thrown. The renderer is a hand-made stub (node has no WebGL): it shows what precompile()
// asks of a renderer and that it cleans up, not what a browser's driver does.
// Time is a virtual clock (setTimeout, clearTimeout and performance.now are swapped for the length of each precompile
// call): the timings below are what precompile() decides (one 10 ms wait per check, the cap, returning on the event),
// exact to the millisecond, and a busy machine cannot stretch them. Measured in real time they went red at load 45+.
//   node --test tools/perf/precompile.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Engine } from '../../src/engine/engine.js';
import { createPost } from '../../src/real/light/post.js';

let disposed = 0;
const origDispose = THREE.WebGLRenderTarget.prototype.dispose;
THREE.WebGLRenderTarget.prototype.dispose = function () { disposed++; return origDispose.call(this); };
const timers = () => process.getActiveResourcesInfo().filter((x) => x === 'Timeout').length;

// readyAfter: isReady() turns true on its Nth call per program (Infinity: never)
function stubRenderer(readyAfter = 3) {
  const canvas = new EventTarget();
  // how many context-lost listeners are on the canvas right now
  const listeners = new Set();
  const add = canvas.addEventListener.bind(canvas), remove = canvas.removeEventListener.bind(canvas);
  canvas.addEventListener = (type, fn, ...rest) => { if (type === 'webglcontextlost') listeners.add(fn); return add(type, fn, ...rest); };
  canvas.removeEventListener = (type, fn, ...rest) => { if (type === 'webglcontextlost') listeners.delete(fn); return remove(type, fn, ...rest); };
  const gl = { lost: false, isContextLost() { return this.lost; } };
  // the target the game was drawing into before precompile (a sentinel: precompile must put exactly it back)
  const before = { isSentinelTarget: true };
  let props = new Map(), target = before;
  const r = {
    domElement: canvas, compiled: 0, isReadyCalls: 0, targetBefore: before, targetsSet: [],
    lostListeners: () => listeners.size,
    getContext: () => gl,
    getRenderTarget: () => target,
    setRenderTarget: (t) => { target = t; r.targetsSet.push(t); },
    get properties() { return { get: (m) => { if (!props.has(m)) props.set(m, {}); return props.get(m); } }; },
    compile(scene) {
      const set = new Set();
      scene.traverse((o) => {
        if (!o.material) return;
        set.add(o.material);
        r.compiled++;
        const p = props.get(o.material) || {};
        let n = 0;
        p.currentProgram = { isReady() { r.isReadyCalls++; if (gl.lost) return null; return ++n >= readyAfter; } };
        props.set(o.material, p);
      });
      return set;
    },
    lose() { gl.lost = true; canvas.dispatchEvent(new Event('webglcontextlost')); },
    restore() { gl.lost = false; props = new Map(); canvas.dispatchEvent(new Event('webglcontextrestored')); }, // three: new WebGLProperties
    reset() { props = new Map(); },
  };
  return r;
}

function stubEngine(r, quality = 'high') {
  const scene = new THREE.Scene();
  for (let i = 0; i < 5; i++) scene.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial()));
  const hidden = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()); hidden.visible = false; scene.add(hidden);
  const post = createPost(r, quality);
  return { renderer: r, scene, camera: new THREE.PerspectiveCamera(), player: { x: 0, y: 0, z: 0 }, titleCamera() {}, ctx: { real: true },
    atmosphere: { update() {}, parts: { post } } };
}

// A virtual clock: timers fire in time order (ties in the order they were set), time moves only from timer to timer
function virtualClock() {
  let now = 0, seq = 0;
  const due = new Map(); // id -> { at, n, fn }
  const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout, now: performance.now };
  return {
    pending: () => due.size,
    now: () => now,
    install() {
      globalThis.setTimeout = (fn, ms = 0, ...args) => { const id = ++seq; due.set(id, { at: now + Math.max(0, Number(ms) || 0), n: id, fn: () => fn(...args) }); return id; };
      globalThis.clearTimeout = (id) => { due.delete(id); };
      performance.now = () => now;
    },
    uninstall() { globalThis.setTimeout = real.setTimeout; globalThis.clearTimeout = real.clearTimeout; delete performance.now; },
    // fire the next timer due at or before `until`; false when there is none
    step(until) {
      let next = null;
      for (const [id, t] of due) if (!next || t.at < next[1].at || (t.at === next[1].at && t.n < next[1].n)) next = [id, t];
      if (!next || next[1].at > until) return false;
      due.delete(next[0]);
      now = next[1].at;
      next[1].fn();
      return true;
    },
    advanceTo(t) { while (this.step(t)); now = Math.max(now, t); },
  };
}
const settle = () => new Promise((r) => setImmediate(r)); // let promise callbacks run (setImmediate is not virtual)

async function run(e, capMs, during) {
  const before = timers();
  disposed = 0;
  const clock = virtualClock();
  clock.install();
  let ms, calls, timersLeft;
  try {
    const t0 = performance.now();
    let settled = false;
    const p = Engine.prototype.precompile.call(e, capMs).finally(() => { settled = true; });
    if (during) during();
    // run the virtual timers one at a time until precompile returns; a wait that never ends fails here instead of hanging
    for (;;) {
      await settle();
      if (settled) break;
      if (!clock.step(t0 + capMs + 1000)) throw new Error(`precompile still waiting ${clock.now() - t0} ms in (cap ${capMs} ms)`);
    }
    await p;
    ms = performance.now() - t0;
    calls = e.renderer.isReadyCalls;
    clock.advanceTo(clock.now() + 60); // as long again as the old real 60 ms wait: anything still polling would show here
    await settle();
    timersLeft = clock.pending();
  } finally {
    clock.uninstall();
  }
  console.log(`# precompile returned after ${ms} virtual ms; timers left ${timersLeft}; targets disposed ${disposed}; lost-listeners left ${e.renderer.lostListeners()}`);
  // in every case: the context-lost listener is off the canvas again, and the render target is the one set before
  assert.equal(e.renderer.lostListeners(), 0, 'context-lost listener left on the canvas');
  assert.equal(e.renderer.getRenderTarget(), e.renderer.targetBefore, 'render target not put back');
  // no real timer either (precompile only sees the virtual ones, so this catches a timer taken from elsewhere)
  assert.equal(timers() - before, 0, 'a real timer left running');
  return { ms, timersLeft, pollingAfter: e.renderer.isReadyCalls - calls, disposed };
}

let uncaught = 0;
process.on('uncaughtException', () => { uncaught++; });

test('normal start: links everything shown, waits until ready, cleans up', async () => {
  const e = stubEngine(stubRenderer(3));
  const res = await run(e, 15000);
  assert.equal(res.ms, 20, `took ${res.ms} ms`); // three answers per program: two 10 ms waits
  assert.equal(e.renderer.compiled, 5 + 5); // 5 shown scene meshes (not the hidden one) + 5 post passes
  // readiness polled through to ready: every program asked until its third answer (true), and not after
  assert.equal(e.renderer.isReadyCalls, 3 * 10);
  assert.equal(res.timersLeft, 0); assert.equal(res.pollingAfter, 0);
  assert.equal(res.disposed, 2); // the engine's and the post chain's 1x1 targets
  // compiled against a temporary target (not the one set before), which was put back afterwards
  assert.ok(e.renderer.targetsSet.some((t) => t && t !== e.renderer.targetBefore && t.isWebGLRenderTarget));
  assert.equal(e.renderer.targetsSet.at(-1), e.renderer.targetBefore);
});

test('while waiting, exactly one context-lost listener is on the canvas; none after', async () => {
  const r = stubRenderer(Infinity);
  let during = -1;
  const res = await run(stubEngine(r), 60, () => { during = r.lostListeners(); });
  assert.equal(during, 1);
  assert.equal(r.lostListeners(), 0);
  assert.equal(res.timersLeft, 0);
});

test('low tier (no post chain): no render target at all', async () => {
  const e = stubEngine(stubRenderer(2), 'low');
  const res = await run(e, 15000);
  assert.equal(e.renderer.compiled, 5);
  assert.equal(res.disposed, 0); assert.equal(res.timersLeft, 0);
});

test('context lost before precompile: returns at once, compiles nothing', async () => {
  const r = stubRenderer(3); r.getContext().lost = true;
  const res = await run(stubEngine(r), 15000);
  assert.equal(res.ms, 0, `took ${res.ms} ms`);
  assert.equal(r.compiled, 0); assert.equal(res.timersLeft, 0); assert.equal(res.disposed, 0);
});

test('context lost while waiting: returns on the lost event, no timer left', async () => {
  const r = stubRenderer(Infinity);
  // lost between two checks (45 ms): returning at 45, not at the check at 50, shows the lost event itself ended the wait
  const res = await run(stubEngine(r), 15000, () => setTimeout(() => r.lose(), 45));
  assert.equal(res.ms, 45, `took ${res.ms} ms`);
  assert.equal(res.timersLeft, 0); assert.equal(res.pollingAfter, 0); assert.equal(res.disposed, 2);
});

test('context lost then restored while waiting: returns, no throw, no timer left', async () => {
  const r = stubRenderer(Infinity);
  const res = await run(stubEngine(r), 15000, () => { setTimeout(() => r.lose(), 33); setTimeout(() => r.restore(), 35); });
  assert.equal(res.ms, 33, `took ${res.ms} ms`); // on the lost event
  assert.equal(res.timersLeft, 0); assert.equal(res.pollingAfter, 0); assert.equal(res.disposed, 2);
});

test('programs gone without a lost event (reset): returns at the next check', async () => {
  const r = stubRenderer(Infinity);
  const res = await run(stubEngine(r), 15000, () => setTimeout(() => r.reset(), 35));
  assert.equal(res.ms, 40, `took ${res.ms} ms`); // the check after the reset (35 ms) is the one at 40 ms
  assert.equal(res.timersLeft, 0); assert.equal(res.pollingAfter, 0); assert.equal(res.disposed, 2);
});

test('isReady() throws on the second tick: returns at once, no timer left, targets disposed', async () => {
  const r = stubRenderer(Infinity);
  const e = stubEngine(r);
  let calls = 0;
  const compile = r.compile;
  r.compile = (scene) => { const set = compile(scene); for (const m of set) { const p = r.properties.get(m).currentProgram; const orig = p.isReady; p.isReady = () => { if (++calls > 10) throw new Error('driver'); return orig(); }; } return set; }; // 10 programs: the 11th call is the second tick's first
  const res = await run(e, 15000);
  assert.equal(res.ms, 10, `took ${res.ms} ms`); // one 10 ms wait, then the throw
  assert.equal(calls, 11);
  assert.equal(res.timersLeft, 0); assert.equal(res.pollingAfter, 0); assert.equal(res.disposed, 2);
});

test('cap expires: returns after the cap, no timer left, targets disposed', async () => {
  const r = stubRenderer(Infinity);
  const res = await run(stubEngine(r), 80);
  assert.equal(res.ms, 80, `took ${res.ms} ms`); // the check at 80 ms sees the cap
  assert.equal(res.timersLeft, 0); assert.equal(res.pollingAfter, 0); assert.equal(res.disposed, 2);
});

test('nothing thrown out of a timer in any case', () => { assert.equal(uncaught, 0); });
