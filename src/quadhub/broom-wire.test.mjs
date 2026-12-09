import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { wireHostedBroom } from './broom-wire.js';
import { registerNpcAction, runNpcAction, hasNpcAction } from '../npcdialog/actions.js';
import { setupDom } from '../econ/testdom.mjs';
import { installBroom, MASTER_PLACE_NAME } from '../broom/install.js';

function fakeNet({ account = { pid: 'p1' } } = {}) {
  const ls = { message: new Set(), state: new Set(), socket: new Set(), auth: new Set() };
  return {
    state: 'online', sent: [], auth: { account },
    sendExt(obj) { if (this.state !== 'online') return false; this.sent.push(JSON.parse(JSON.stringify(obj))); return true; },
    on(ev, fn) { ls[ev].add(fn); return () => ls[ev].delete(fn); },
    deliver(m) { for (const fn of [...ls.message]) fn(m); },
  };
}

test('wireHostedBroom hides fallback master, wires openBroomMaster, sets Tree Ring place, and restores on dispose', () => {
  const calls = [];
  let openResult = true;
  const api = {
    places: [{ name: 'Argenta Hall', x: 1, z: 2 }, { name: 'The Quad', x: 140, z: 507 }],
    broom: {
      setExternalMaster(on) { calls.push(['ext', on]); },
      openBroomMaster() { calls.push(['open']); return openResult; },
    },
  };

  const w = wireHostedBroom(api, { x: 152.5, z: 531.2 });
  try {
    assert.deepEqual(calls, [['ext', true]]);
    assert.equal(hasNpcAction('openBroomMaster'), true);
    assert.deepEqual(api.places.map((p) => p.name), ['Argenta Hall', MASTER_PLACE_NAME, 'The Quad']);
    assert.deepEqual(api.places[1], {
      name: MASTER_PLACE_NAME,
      kind: 'poi',
      x: 152.5,
      z: 531.2,
      aka: ['Broom upgrades', 'Broom workbench', 'Brooms'],
    });

    assert.equal(runNpcAction('openBroomMaster', { npcId: 'hub-brooms' }), true);
    openResult = false;
    assert.equal(runNpcAction('openBroomMaster', { npcId: 'hub-brooms' }), false);
    assert.deepEqual(calls, [['ext', true], ['open'], ['open']]);
  } finally {
    w.dispose();
  }

  assert.equal(hasNpcAction('openBroomMaster'), false);
  assert.deepEqual(api.places.map((p) => p.name), ['Argenta Hall', 'The Quad']);
  assert.deepEqual(calls.at(-1), ['ext', false]);
});

test('wireHostedBroom sets api.broomMasterExternal when api.broom is not installed yet and respects pre-registered action', () => {
  let customCalls = 0;
  const pre = registerNpcAction('openBroomMaster', () => { customCalls++; return true; });
  const api = { places: [{ name: 'The Quad', x: 140, z: 507 }] };
  const w = wireHostedBroom(api, { x: 152.5, z: 531.2 });
  try {
    assert.equal(api.broomMasterExternal, true);
    assert.equal(api.places.some((p) => p.name === MASTER_PLACE_NAME), false, 'no place entry when api.broom is absent');
    assert.equal(runNpcAction('openBroomMaster'), true);
    assert.equal(customCalls, 1, 'pre-registered handler kept');
  } finally {
    w.dispose();
    pre();
  }
  assert.equal(api.broomMasterExternal, false);
  assert.equal(hasNpcAction('openBroomMaster'), false);
});

test('wireHostedBroom integrates with real installBroom: hides fallback NPC and opens panel through openBroomMaster', () => {
  const dom = setupDom();
  const hud = dom.el('div');
  hud.className = 'ui-hud';
  dom.doc.body.append(hud);
  const net = fakeNet();
  const engine = { net, events: new EventTarget(), step() {} };
  const fly = { flying: false, setSkins() {}, setSkin() {} };
  const api = { fly, places: [{ name: 'Argenta Hall', x: 1, z: 2 }, { name: 'The Quad', x: 139.88, z: 507.26 }] };
  const toasts = [];
  const ui = { showToast: (t) => toasts.push(t), closeMap() {} };
  const made = [];
  const createMaster = () => {
    const m = { visible: false, pos: { x: 145.8, z: 492.0 }, setVisible(on) { m.visible = !!on; }, update() {}, dispose() {} };
    made.push(m);
    return m;
  };

  const broomInst = installBroom(engine, api, ui, {
    doc: dom.doc, win: dom.win, createMaster,
    timers: { setTimer: dom.setTimer, clearTimer: dom.clearTimer, now: () => 0 },
  });
  net.deliver({ t: 'broom_cfg', on: true, v: 1 });
  assert.equal(made[0].visible, true, 'fallback master visible before Quad hub attaches');
  assert.equal(api.places.find((p) => p.name === MASTER_PLACE_NAME)?.x, 145.8);

  const wire = wireHostedBroom(api, { x: 152.5, z: 531.2 });
  try {
    assert.equal(made[0].visible, false, 'fallback master hidden once Quad hub attaches');
    assert.equal(api.places.find((p) => p.name === MASTER_PLACE_NAME)?.x, 152.5, 'place moved to Tree Ring stall');
    assert.equal(runNpcAction('openBroomMaster'), true, 'openBroomMaster opens the Broom Master panel');
    assert.ok(hud.querySelector('.broom-panel'), 'Broom Master panel mounted in HUD');

    net.deliver({ t: 'broom_cfg', on: false, v: 1 });
    assert.equal(runNpcAction('openBroomMaster'), false, 'returns false when server broom upgrades are off');
    assert.equal(toasts.length, 1);
  } finally {
    wire.dispose();
    assert.equal(made[0].visible, false, 'stays hidden while server cfg is off');
    net.deliver({ t: 'broom_cfg', on: true, v: 1 });
    assert.equal(made[0].visible, true, 'fallback master returns after Quad hub dispose');
    assert.equal(api.places.find((p) => p.name === MASTER_PLACE_NAME)?.x, 145.8);
    broomInst.dispose();
  }
  assert.equal(hasNpcAction('openBroomMaster'), false);
});

test('broom-wire.js imports nothing from src/broom so VITE_BROOM_UPGRADES=0 stays clean', () => {
  const src = readFileSync(new URL('./broom-wire.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /\.\.\/broom\//, 'must not import from src/broom/');
});
