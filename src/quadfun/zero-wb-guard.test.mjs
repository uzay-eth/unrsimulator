// First-10-min item #10: at 0 WB a walk-up (E, the proximity prompt, talking to Mateo) never opens the paid Claw or Food
// Truck modal; it shows the hint 'Earn WB from quests & errands' instead. The Photo Booth and Juno stay free, an unknown
// balance (offline, not told yet) opens as before, and the direct API (openClaw, openTruck, openAttraction) still opens.
// installQuadFun runs for real; only its scenery, audio and modal modules are stubbed (a loader hook, scoped to
// src/quadfun/index.js's own imports), so no three.js or CSS is loaded.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { setupDom, fire } from '../econ/testdom.mjs';
import { QUADFUN_NPC_IDS, quadFunSpots } from '../../shared/quadfun.js';

const INDEX_URL = new URL('./index.js', import.meta.url).href;
const STUBS = {
  './quadfun.css': [],
  './photobooth.css': [],
  '../../shared/quad-hub.js': ['quadFrame', 'quadOutline'],
  '../xmas/switch.js': ['xmasOn'],
  '../econ/layers.js': ['createLayers'],
  '../econ/inventory.js': ['setKeepsakeIconProvider'],
  './switch.js': ['isCompetitiveMode', 'quadFunOn'],
  './build.js': ['buildQuadFun', 'createBuffVfx'],
  './markers.js': ['createQuadFunMarkers'],
  './busker-audio.js': ['createBuskerAudio'],
  './client.js': ['createQuadFunClient'],
  './photobooth.js': ['createPhotoBooth'],
  './claw-ui.js': ['createClawUi'],
  './truck-ui.js': ['createTruckUi'],
  './busker-ui.js': ['createBuskerUi'],
  './buff-hud.js': ['createBuffHud'],
  './icons.js': ['keepsakeIconSvg'],
};
const sources = {};
for (const [spec, names] of Object.entries(STUBS)) {
  sources[spec] = names.map((n) => `export const ${n} = (...a) => globalThis.__qfStubs.${n}(...a);`).join('\n');
}
register('data:text/javascript,' + encodeURIComponent(`
let d;
export function initialize(data) { d = data; }
export async function resolve(spec, ctx, next) {
  if (ctx.parentURL === d.index && Object.hasOwn(d.sources, spec)) return { url: 'qfstub:///' + encodeURIComponent(spec), shortCircuit: true };
  return next(spec, ctx);
}
export async function load(url, ctx, next) {
  if (url.startsWith('qfstub:///')) return { format: 'module', source: d.sources[decodeURIComponent(url.slice(10))], shortCircuit: true };
  return next(url, ctx);
}`), { data: { index: INDEX_URL, sources } });

const qf = await import(INDEX_URL);
const { installQuadFun, zeroWbBlocks, knownWb, kioskPromptText, PAID_ATTRACTIONS, ZERO_WB_HINT } = qf;

/** An object whose listed members are real and every other member is a no-op function. */
function noop(over = {}) {
  return new Proxy(over, {
    get(t, p) {
      if (typeof p === 'symbol') return undefined;
      if (p in t) return t[p];
      return () => undefined;
    },
  });
}

function rig({ silver = 0, econ = true, qfOn = true, qfOk = true } = {}) {
  const dom = setupDom();
  const opened = [];
  const toasts = [];
  const dialogues = [];
  const econClient = econ ? { active: true, state: silver == null ? null : { silver } } : null;
  const qfClient = noop({
    cfg: { on: qfOn, profErrands: true },
    state: { ok: qfOk, board: [], dance: { dancers: [] } },
    silver: null,
    on: () => () => {},
    hasBuff: () => false,
    syncedNow: () => 0,
  });
  const modal = (name) => noop({ isOpen: () => false, open: () => { opened.push(name); }, close: () => {}, active: false });
  globalThis.__qfStubs = {
    quadOutline: () => [],
    quadFrame: () => ({ toWorld: (x, z) => [x, z], headingOf: () => 0 }),
    xmasOn: () => false,
    createLayers: () => noop(),
    setKeepsakeIconProvider: () => {},
    isCompetitiveMode: () => false,
    quadFunOn: () => true,
    buildQuadFun: () => noop({ root: {}, colliders: [] }),
    createBuffVfx: () => noop({ active: false }),
    createQuadFunMarkers: () => noop({ count: 0 }),
    createBuskerAudio: () => noop(),
    createQuadFunClient: () => qfClient,
    createPhotoBooth: () => noop({ active: false, enter: () => { opened.push('photo'); }, exit: () => {} }),
    createClawUi: () => modal('claw'),
    createTruckUi: () => modal('truck'),
    createBuskerUi: () => modal('busker'),
    createBuffHud: () => noop(),
    keepsakeIconSvg: () => '',
  };
  const spots = quadFunSpots({ profErrands: true });
  const at = (id) => spots.find((s) => s.id === id);
  const player = { x: 0, z: 0, mode: 'walk', place() {} };
  const engine = {
    scene: { add() {} },
    world: {},
    ctx: { heightAt: () => 0 },
    quality: 'high',
    collision: { add() {} },
    npcs: { addHubPerson() {} },
    player,
    talk: () => null,
    step() {},
  };
  const ui = {
    showDialogue(npc) { dialogues.push(npc?.id); return true; },
    showToast(t) { toasts.push(t); },
  };
  const api = { profErrands: true, econ: { client: econClient }, isMobile: false };
  const handle = installQuadFun(engine, api, ui, dom.doc.body, new URLSearchParams());
  assert.ok(handle, 'installed');
  const prompt = dom.doc.body.querySelector('[data-qf-prompt]');
  const standAt = (id) => { const s = at(id); player.x = s.lx; player.z = s.lz; engine.step(0.016); };
  return { handle, engine, ui, api, econClient, qfClient, opened, toasts, dialogues, prompt, standAt, dom };
}

test('the guard: only the claw and the truck are paid, and only a known 0 WB blocks a walk-up open', () => {
  assert.deepEqual([...PAID_ATTRACTIONS], ['claw', 'truck']);
  assert.equal(ZERO_WB_HINT, 'Earn WB from quests & errands');
  const on = { cfg: { on: true }, state: { ok: true } };
  const broke = { econClient: { state: { silver: 0 } }, client: on };
  for (const id of ['claw', 'truck']) assert.equal(zeroWbBlocks(id, broke), true, id);
  for (const id of ['photo', 'busker', 'nope']) assert.equal(zeroWbBlocks(id, broke), false, id);
  assert.equal(zeroWbBlocks('claw', { econClient: { state: { silver: 15 } }, client: on }), false, '15 WB');
  assert.equal(zeroWbBlocks('claw', { econClient: { state: { silver: 1 } }, client: on }), false, '1 WB: the modal explains the price');
  assert.equal(zeroWbBlocks('claw', { econClient: { state: null }, client: on }), false, 'ECON not told yet');
  assert.equal(zeroWbBlocks('claw', { econClient: null, client: { ...on, silver: 0 } }), true, 'the quadfun balance when ECON has none');
  assert.equal(zeroWbBlocks('claw', { econClient: null, client: on }), false, 'no balance anywhere');
  assert.equal(zeroWbBlocks('claw', { econClient: { state: { silver: 0 } }, client: { cfg: { on: false }, state: { ok: true } } }), false, 'quadfun off');
  assert.equal(zeroWbBlocks('claw', { econClient: { state: { silver: 0 } }, client: { cfg: { on: true }, state: { ok: false } } }), false, 'quadfun not online');
  assert.equal(zeroWbBlocks('claw', { econClient: { state: { silver: 0, ok: false } }, client: on }), false, 'ECON state refused');
  assert.equal(knownWb({ state: { silver: 7 } }, { silver: 3 }), 7);
  assert.equal(knownWb({ state: null }, { silver: 3 }), 3);
  assert.equal(knownWb(null, null), null);
  assert.equal(kioskPromptText('claw', { broke: true }), 'Wolf Pack Claw · Earn WB from quests & errands');
  assert.equal(kioskPromptText('claw', { broke: true, mobile: true }), 'Wolf Pack Claw · Earn WB from quests & errands');
  assert.equal(kioskPromptText('claw'), 'E · Play Wolf Pack Claw');
  assert.equal(kioskPromptText('claw', { mobile: true }), 'Play Wolf Pack Claw');
  assert.equal(kioskPromptText('photo', { broke: true }), 'E · Step into Photo Booth');
});

test('0 WB: E and the prompt at the Claw show the hint, never the modal; the prompt names the hint', () => {
  const r = rig({ silver: 0 });
  try {
    r.standAt('claw');
    assert.equal(r.prompt.hidden, false);
    assert.equal(r.prompt.textContent, 'Wolf Pack Claw · Earn WB from quests & errands');
    const hit = r.engine.talk();
    assert.equal(hit?.id, 'qf-claw', 'E is still handled by the kiosk (nothing else fires)');
    assert.deepEqual(r.opened, []);
    assert.deepEqual(r.toasts, [ZERO_WB_HINT]);
    fire(r.prompt, 'click');
    assert.deepEqual(r.opened, []);
    assert.deepEqual(r.toasts, [ZERO_WB_HINT, ZERO_WB_HINT]);
  } finally { r.handle.dispose(); }
});

test('0 WB: talking to Mateo shows the hint, never the truck modal; Juno and the Photo Booth stay free', () => {
  const r = rig({ silver: 0 });
  try {
    assert.equal(r.ui.showDialogue({ id: QUADFUN_NPC_IDS.truck }), true);
    assert.deepEqual(r.opened, []);
    assert.deepEqual(r.toasts, [ZERO_WB_HINT]);
    assert.deepEqual(r.dialogues, [], 'no dead-end dialogue either');
    assert.equal(r.ui.showDialogue({ id: QUADFUN_NPC_IDS.busker }), true);
    assert.deepEqual(r.opened, ['busker']);
    r.standAt('photo');
    assert.equal(r.prompt.textContent, 'E · Step into Photo Booth');
    r.engine.talk();
    assert.deepEqual(r.opened, ['busker', 'photo']);
    assert.equal(r.ui.showDialogue({ id: 'someone-else' }), true);
    assert.deepEqual(r.dialogues, ['someone-else'], 'other NPCs talk as before');
    assert.equal(r.toasts.length, 1);
  } finally { r.handle.dispose(); }
});

test('with WB the walk-ups open the paid modals as before, and the prompt follows the balance live', () => {
  const r = rig({ silver: 15 });
  try {
    r.standAt('claw');
    assert.equal(r.prompt.textContent, 'E · Play Wolf Pack Claw');
    r.engine.talk();
    fire(r.prompt, 'click');
    r.ui.showDialogue({ id: QUADFUN_NPC_IDS.truck });
    assert.deepEqual(r.opened, ['claw', 'claw', 'truck']);
    assert.deepEqual(r.toasts, []);
    // the last claw play spent it all: the prompt turns into the hint without walking away
    r.econClient.state = { silver: 0 };
    r.engine.step(0.016);
    assert.equal(r.prompt.textContent, 'Wolf Pack Claw · Earn WB from quests & errands');
    r.econClient.state = { silver: 30 }; // NevadaFIT's +30 WB arrives
    r.engine.step(0.016);
    assert.equal(r.prompt.textContent, 'E · Play Wolf Pack Claw');
    r.engine.talk();
    assert.deepEqual(r.opened, ['claw', 'claw', 'truck', 'claw']);
  } finally { r.handle.dispose(); }
});

test('an unknown balance (offline, ECON not told yet, no ECON) or quadfun not online opens as before', () => {
  for (const opts of [{ silver: null }, { econ: false }, { silver: 0, qfOk: false }, { silver: 0, qfOn: false }]) {
    const r = rig(opts);
    try {
      r.standAt('claw');
      assert.equal(r.prompt.textContent, 'E · Play Wolf Pack Claw', JSON.stringify(opts));
      r.engine.talk();
      r.ui.showDialogue({ id: QUADFUN_NPC_IDS.truck });
      assert.deepEqual(r.opened, ['claw', 'truck'], JSON.stringify(opts));
      assert.deepEqual(r.toasts, []);
    } finally { r.handle.dispose(); }
  }
});

test('0 WB: the direct API (QA, explicit inspection) still opens the paid modals', () => {
  const r = rig({ silver: 0 });
  try {
    r.handle.openClaw();
    r.handle.openTruck();
    r.handle.openAttraction('claw');
    r.handle.openAttraction('truck');
    assert.deepEqual(r.opened, ['claw', 'truck', 'claw', 'truck']);
    assert.deepEqual(r.toasts, []);
    assert.equal(r.handle.openInteractive('claw'), false);
    assert.equal(r.handle.openInteractive('photo'), true);
    assert.deepEqual(r.opened, ['claw', 'truck', 'claw', 'truck', 'photo']);
    assert.deepEqual(r.toasts, [ZERO_WB_HINT]);
  } finally { r.handle.dispose(); }
});
