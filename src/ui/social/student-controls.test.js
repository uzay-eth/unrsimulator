import assert from 'node:assert/strict';
import test from 'node:test';
import { Worker, isMainThread, workerData, parentPort } from 'node:worker_threads';
import { once } from 'node:events';

// A fresh realm per URL lets the real config read the switch at module load, as on navigation.
if (isMainThread) {
  for (const enabled of [false, true]) {
    test(enabled ? 'Student social taps use the existing click and autopilot paths' :
      'Student controls match main with SOCIAL_MENU off', async () => {
      const worker = new Worker(new URL(import.meta.url), { workerData: enabled });
      const [trace] = await once(worker, 'message');
      assert.deepEqual(trace, {
        touchQueued: enabled, picked: enabled ? [[31, 47]] : [],
        autopilotFrames: enabled ? 2 : 0, controllerInputs: enabled ? ['auto', 'auto'] : ['manual', 'manual'],
      });
    });
  }
} else {
  globalThis.location = new URL(workerData ? 'http://localhost/?social=1' : 'http://localhost/');
  const { SOCIAL_MENU } = await import('../../config.js');
  const { Engine } = await import('../../engine/engine.js');
  const { Input } = await import('../../engine/input.js');
  const { createTouch } = await import('../touch.js');
  class Element extends EventTarget {
    children = [];
    append(...els) { this.children.push(...els); }
    appendChild(el) { this.append(el); }
    setPointerCapture() {}
    setAttribute() {}
  }
  globalThis.document = Object.assign(new EventTarget(), { createElement: () => new Element() });
  globalThis.addEventListener = () => {};
  const input = new Input(new Element());
  const api = { input: input.api() };
  if (SOCIAL_MENU) api.attachSocial = () => {};
  const touch = createTouch(api, { isAdv: () => false });
  const surface = touch.el.children[0];
  for (const type of ['pointerdown', 'pointerup']) {
    surface.dispatchEvent(Object.assign(new Event(type), { pointerId: 1, clientX: 31, clientY: 47 }));
  }
  const trace = { touchQueued: !!input.clickQueued, picked: [], autopilotFrames: 0, controllerInputs: [] };
  // Desktop also queues clicks in Student look on main. The engine must consume and ignore them.
  if (!input.clickQueued) api.input.tapAt(31, 47);
  const { Autopilot } = await import('../../engine/autopilot.js');
  const { Mesh, PlaneGeometry, Scene, PerspectiveCamera } = await import('three');
  globalThis.innerWidth = 62; globalThis.innerHeight = 94;
  const camera = new PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 100);
  camera.position.set(0, 10, 20); camera.lookAt(8, 0, 0); camera.updateMatrixWorld();
  const ground = new Mesh(new PlaneGeometry(100, 100).rotateX(-Math.PI / 2));
  const ctx = { scene: new Scene(), heightAt: () => 0, waterAt: () => false, events: new EventTarget(),
    world: { meta: { bounds: { minX: -50, maxX: 50, minZ: -50, maxZ: 50 } } } };
  const autopilot = new Autopilot(ctx, { solidAt: () => false });
  const steer = autopilot.input.bind(autopilot);
  autopilot.input = (...args) => { trace.autopilotFrames++; return steer(...args); };
  const update = () => {};
  const engine = Object.assign(Object.create(Engine.prototype), {
    look: { style: 'student' }, playing: true, settings: { clickToMove: true, targetSelect: true }, input, camera, autopilot,
    handleClick(click) { trace.picked.push([click.x, click.y]); Engine.prototype.handleClick.call(this, click); },
    player: { x: 0, y: 0, z: 0, heading: 0, state: () => ({}),
      update(dt, controls) { trace.controllerInputs.push(controls === input ? 'manual' : 'auto'); } },
    avatar: { object: { position: { set() {} }, rotation: {} }, update },
    terrain: { update, meshes: () => [ground] }, trees: { update }, labels: { update }, follow: { update, yaw: 0 },
    buildings: { nightUniform: {}, mesh: new Mesh() }, atmosphere: { update, getState: () => ({}) },
  });

  engine.step(1 / 60);
  engine.step(1 / 60);
  assert.equal(autopilot.active, workerData);
  if (workerData) assert.ok(Math.abs(autopilot.goal[0] - 8) < 0.001);
  parentPort.postMessage(trace);
}
