// docs/fix/C: Engine.precompile() (src/engine/engine.js) and the post chain's precompile (src/real/light/post.js)
// against a stub renderer and a stub WebGL context: normal start, context lost before, lost during, lost then restored,
// a reset without a lost event, the cap expiring. In each: how long precompile() takes, no timer left running, every
// temporary render target disposed, the context-lost listener taken off the canvas again, the render target that was
// set before put back, nothing thrown. The renderer is a hand-made stub (node has no WebGL): it shows what precompile()
// asks of a renderer and that it cleans up, not what a browser's driver does.
//   node --test tools/perf/precompile.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Engine } from '../../src/engine/engine.js';
import { createPost } from '../../src/real/light/post.js';

let disposed = 0;
const origDispose = THREE.WebGLRenderTarget.prototype.dispose;
THREE.WebGLRenderTarget.prototype.dispose = function () { disposed++; return origDispose.call(this); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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

async function run(e, capMs, during) {
  const before = timers();
  disposed = 0;
  const t0 = performance.now();
  const p = Engine.prototype.precompile.call(e, capMs);
  if (during) during();
  await p;
  const ms = performance.now() - t0;
  const calls = e.renderer.isReadyCalls;
  await sleep(60);
  console.log(`# precompile returned after ${ms.toFixed(1)} ms; timers left ${timers() - before}; targets disposed ${disposed}; lost-listeners left ${e.renderer.lostListeners()}`);
  // in every case: the context-lost listener is off the canvas again, and the render target is the one set before
  assert.equal(e.renderer.lostListeners(), 0, 'context-lost listener left on the canvas');
  assert.equal(e.renderer.getRenderTarget(), e.renderer.targetBefore, 'render target not put back');
  return { ms, timersLeft: timers() - before, pollingAfter: e.renderer.isReadyCalls - calls, disposed };
}

let uncaught = 0;
process.on('uncaughtException', () => { uncaught++; });

test('normal start: links everything shown, waits until ready, cleans up', async () => {
  const e = stubEngine(stubRenderer(3));
  const res = await run(e, 15000);
  assert.ok(res.ms < 200, `took ${res.ms} ms`);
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
  assert.ok(res.ms < 20, `took ${res.ms} ms`);
  assert.equal(r.compiled, 0); assert.equal(res.timersLeft, 0); assert.equal(res.disposed, 0);
});

test('context lost while waiting: returns on the lost event, no timer left', async () => {
  const r = stubRenderer(Infinity);
  const res = await run(stubEngine(r), 15000, () => setTimeout(() => r.lose(), 40));
  assert.ok(res.ms >= 35 && res.ms < 120, `took ${res.ms} ms`);
  assert.equal(res.timersLeft, 0); assert.equal(res.pollingAfter, 0); assert.equal(res.disposed, 2);
});

test('context lost then restored while waiting: returns, no throw, no timer left', async () => {
  const r = stubRenderer(Infinity);
  const res = await run(stubEngine(r), 15000, () => { setTimeout(() => r.lose(), 30); setTimeout(() => r.restore(), 35); });
  assert.ok(res.ms < 120, `took ${res.ms} ms`);
  assert.equal(res.timersLeft, 0); assert.equal(res.pollingAfter, 0); assert.equal(res.disposed, 2);
});

test('programs gone without a lost event (reset): returns at the next check', async () => {
  const r = stubRenderer(Infinity);
  const res = await run(stubEngine(r), 15000, () => setTimeout(() => r.reset(), 30));
  assert.ok(res.ms < 120, `took ${res.ms} ms`);
  assert.equal(res.timersLeft, 0); assert.equal(res.pollingAfter, 0); assert.equal(res.disposed, 2);
});

test('isReady() throws on the second tick: returns at once, no timer left, targets disposed', async () => {
  const r = stubRenderer(Infinity);
  const e = stubEngine(r);
  let calls = 0;
  const compile = r.compile;
  r.compile = (scene) => { const set = compile(scene); for (const m of set) { const p = r.properties.get(m).currentProgram; const orig = p.isReady; p.isReady = () => { if (++calls > 10) throw new Error('driver'); return orig(); }; } return set; }; // 10 programs: the 11th call is the second tick's first
  const res = await run(e, 15000);
  assert.ok(res.ms >= 8 && res.ms < 60, `took ${res.ms} ms`); // one 10 ms wait, then the throw
  assert.equal(calls, 11);
  assert.equal(res.timersLeft, 0); assert.equal(res.pollingAfter, 0); assert.equal(res.disposed, 2);
});

test('cap expires: returns after the cap, no timer left, targets disposed', async () => {
  const r = stubRenderer(Infinity);
  const res = await run(stubEngine(r), 80);
  assert.ok(res.ms >= 75 && res.ms < 200, `took ${res.ms} ms`);
  assert.equal(res.timersLeft, 0); assert.equal(res.pollingAfter, 0); assert.equal(res.disposed, 2);
});

test('nothing thrown out of a timer in any case', () => { assert.equal(uncaught, 0); });
