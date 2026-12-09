// Deterministic Node tests for the broom flight model against real campus terrain & building colliders.
// Runs under `npm test` (no browser, no THREE).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Grid, makeHeightAt } from '../world/data.js';
import { Collision } from '../engine/collision.js';
import { Controller } from '../player/controller.js';
import { createProgress } from '../progress/index.js';
import { MAX_SPEED, WORLD } from '../../shared/protocol.js';
import { createFly } from '../../server/fly/index.js';
import { createBroomSync } from './sync.js';
import { FLY, createFlightState, startFlight, stepFlight, ceilingAt, solidInBand, faceCameraYaw, flightLookYaw } from './physics.js';

const DATA_DIR = new URL('../../public/data/', import.meta.url);
const world = JSON.parse(fs.readFileSync(new URL('world.json', DATA_DIR), 'utf8'));
const readBin = (name) => {
  const buf = fs.readFileSync(new URL(name, DATA_DIR));
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
};
const terrain = new Grid(world.meta.terrain, readBin('terrain.bin'));
const far = new Grid(world.meta.far, readBin('far.bin'));
const heightAt = makeHeightAt(terrain, far);

const col = new Collision();
const buildingColliders = [];
for (const b of world.buildings) {
  const c = { type: 'poly', pts: b.fp, y0: b.base - 2, y1: b.eave, id: b.id, name: b.name };
  col.add(c);
  buildingColliders.push(c);
}

const waterPolys = world.areas.filter((a) => a.kind === 'water');
const waterAt = (x, z) => waterPolys.some((a) => Collision.inside(a.ring, x, z) && !(a.holes || []).some((h) => Collision.inside(h, x, z)));
const ctx = { world, heightAt, waterAt, events: new EventTarget() };

const quad = world.places.find((p) => p.name === 'The Quad');
const morrill = world.buildings.find((b) => b.name === 'Morrill Hall');
const mackaySci = world.buildings.find((b) => b.name === 'Mackay Science');
const studentUnion = world.buildings.find((b) => b.name === 'Joe Crowley Student Union');
const lake = world.places.find((p) => p.name === 'Manzanita Lake');

function centroid(fp) {
  let sx = 0;
  let sz = 0;
  for (const [x, z] of fp) {
    sx += x;
    sz += z;
  }
  return [sx / fp.length, sz / fp.length];
}

function insideAnyBuildingBelowHeight(x, y, z, tol = 0.02) {
  for (const c of col.near(x, z, 0)) {
    if (c.type !== 'poly') continue;
    if (y >= c.y1 - tol || y + FLY.BODY_H <= c.y0) continue;
    if (x < c.bb[0] || x > c.bb[2] || z < c.bb[1] || z > c.bb[3]) continue;
    if (Collision.inside(c.pts, x, z)) return c;
  }
  return null;
}

test('broom takeoff: lifts cleanly from standing on the Quad into a smooth hover', () => {
  const p = new Controller(ctx, col);
  p.place(quad.x, quad.z, -Math.PI / 2);
  const startY = p.y;

  const st = createFlightState();
  startFlight(st, p, ctx, col);

  const idle = { moveX: 0, moveY: 0, analog: 0, climb: false, dive: false, dash: false };
  for (let i = 0; i < 90; i++) {
    stepFlight(st, 1 / 60, idle, -Math.PI / 2, ctx, col);
    assert.ok(st.y >= heightAt(st.x, st.z) - 1e-6, 'never below ground during takeoff');
    assert.equal(insideAnyBuildingBelowHeight(st.x, st.y, st.z), null, 'never inside building during takeoff');
  }
  assert.ok(st.y - startY >= 1.2 && st.y - startY <= 2.4, `expected hover ~1.75 m above ground, got ${(st.y - startY).toFixed(2)} m`);
  assert.equal(st.grounded, false, 'airborne after kickoff hover');
  assert.ok(Math.abs(st.vy) < 0.25, `settled into gentle hover (vy=${st.vy.toFixed(3)})`);
});

test('broom cruise, dash, banking, and protocol MAX_SPEED safety', () => {
  const p = new Controller(ctx, col);
  p.place(quad.x, quad.z, -Math.PI / 2);
  const st = createFlightState();
  startFlight(st, p, ctx, col);

  // Climb to clear campus rooftops first
  for (let i = 0; i < 180; i++) {
    stepFlight(st, 1 / 60, { moveX: 0, moveY: 0, analog: 0, climb: true, dive: false, dash: false }, -Math.PI / 2, ctx, col);
  }
  assert.ok(st.agl > 20, `climbed clear of roofs (agl=${st.agl.toFixed(1)} m)`);

  // Cruise straight: ~25 mph (11.2 m/s) with eased acceleration
  let speedAt05s = 0;
  for (let i = 0; i < 180; i++) {
    stepFlight(st, 1 / 60, { moveX: 0, moveY: 1, analog: 1, climb: false, dive: false, dash: false }, -Math.PI / 2, ctx, col);
    if (i === 30) speedAt05s = st.speed;
  }
  const cruiseSpeed = st.speed;
  const cruiseMph = cruiseSpeed * FLY.MPS_TO_MPH;
  assert.ok(speedAt05s > 2 && speedAt05s < cruiseSpeed * 0.92, `eased acceleration (${speedAt05s.toFixed(2)} -> ${cruiseSpeed.toFixed(2)} m/s)`);
  assert.ok(cruiseMph >= 23 && cruiseMph <= 27, `cruise speed ~25 mph, got ${cruiseMph.toFixed(1)} mph`);

  // Dash + steep dive: faster than cruise, still strictly under MAX_SPEED (18 m/s)
  let maxObserved = 0;
  for (let i = 0; i < 120; i++) {
    stepFlight(st, 1 / 60, { moveX: 0, moveY: 1, analog: 1, climb: false, dive: i < 40, dash: true }, -Math.PI / 2, ctx, col);
    maxObserved = Math.max(maxObserved, st.speed);
  }
  assert.ok(maxObserved > cruiseSpeed * 1.35, `dash faster than cruise (${maxObserved.toFixed(2)} vs ${cruiseSpeed.toFixed(2)} m/s)`);
  assert.ok(maxObserved < MAX_SPEED, `max horizontal speed ${maxObserved.toFixed(2)} must stay < MAX_SPEED (${MAX_SPEED})`);

  // Hard left turn produces positive bank into the turn
  let maxLeftBank = 0;
  for (let i = 0; i < 60; i++) {
    stepFlight(st, 1 / 60, { moveX: -1, moveY: 0, analog: 1, climb: false, dive: false, dash: false }, st.heading, ctx, col);
    maxLeftBank = Math.max(maxLeftBank, st.bank);
  }
  assert.ok(maxLeftBank > 0.25 && maxLeftBank <= FLY.MAX_BANK + 1e-6, `left turn banks positively (${maxLeftBank.toFixed(2)} rad)`);
});

test('broom ceiling: holds at ~150 m AGL and never exceeds WORLD.maxY', () => {
  const p = new Controller(ctx, col);
  p.place(quad.x, quad.z, 0);
  const st = createFlightState();
  startFlight(st, p, ctx, col);

  const climbCtrl = { moveX: 0, moveY: 1, analog: 1, climb: true, dive: false, dash: false };
  let maxAgl = 0;
  for (let i = 0; i < 60 * 30; i++) {
    stepFlight(st, 1 / 60, climbCtrl, 0, ctx, col);
    const g = heightAt(st.x, st.z);
    const ceil = ceilingAt(st.x, st.z, ctx);
    maxAgl = Math.max(maxAgl, st.y - g);
    assert.ok(st.y <= ceil + 1e-4, `exceeded ceiling ${ceil.toFixed(2)} at y=${st.y.toFixed(2)}`);
    assert.ok(st.y <= WORLD.maxY, `exceeded WORLD.maxY at y=${st.y.toFixed(2)}`);
  }
  assert.ok(maxAgl >= 145 && maxAgl <= 150.01, `reached ~150 m AGL ceiling (maxAgl=${maxAgl.toFixed(2)} m)`);
});

test('broom roof landing: lands cleanly on flat campus roofs (Mackay Science, Student Union) and can take off again', () => {
  for (const b of [mackaySci, studentUnion]) {
    assert.ok(b, 'expected campus building');
    const [cx, cz] = centroid(b.fp);
    assert.ok(Collision.inside(b.fp, cx, cz), `${b.name} centroid inside footprint`);

    const st = createFlightState();
    st.x = cx;
    st.z = cz;
    st.y = b.eave + 14;
    st.grounded = false;

    const diveCtrl = { moveX: 0, moveY: 0, analog: 0, climb: false, dive: true, dash: false };
    for (let i = 0; i < 60 * 4; i++) {
      stepFlight(st, 1 / 60, diveCtrl, 0, ctx, col);
      assert.ok(st.y >= b.eave - 1e-4, `${b.name}: never fell through roof (y=${st.y.toFixed(3)} vs eave=${b.eave.toFixed(3)})`);
      assert.equal(insideAnyBuildingBelowHeight(st.x, st.y, st.z), null, `${b.name}: never inside building`);
    }
    assert.ok(Math.abs(st.y - b.eave) < 0.05, `${b.name}: landed on roof at ${st.y.toFixed(2)} m (eave ${b.eave.toFixed(2)} m)`);
    assert.equal(st.grounded, true, `${b.name}: grounded on roof`);

    // Take back off cleanly from the roof
    const climbCtrl = { moveX: 0, moveY: 0, analog: 0, climb: true, dive: false, dash: false };
    for (let i = 0; i < 60; i++) stepFlight(st, 1 / 60, climbCtrl, 0, ctx, col);
    assert.ok(st.y > b.eave + 5, `${b.name}: climbed back off roof to ${st.y.toFixed(2)} m`);
    assert.equal(st.grounded, false);
  }
});

test('broom collision: never enters Morrill Hall or surrounding buildings at full dash speed or steep dive', () => {
  const [mx, mz] = centroid(morrill.fp);
  const p = new Controller(ctx, col);
  p.place(quad.x, quad.z, -Math.PI / 2);
  const st = createFlightState();
  startFlight(st, p, ctx, col);

  // Aim straight into the north facade of Morrill Hall at mid-wall height and dash hard
  const yawToMorrill = Math.atan2(-(mz - st.z), mx - st.x);
  st.heading = yawToMorrill;
  st.y = morrill.base + 5;
  st.takeoffT = 0;

  let violations = 0;
  let minGroundGap = Infinity;
  for (let i = 0; i < 60 * 8; i++) {
    stepFlight(st, 1 / 60, { moveX: 0, moveY: 1, analog: 1, climb: false, dive: i % 90 > 60, dash: true }, yawToMorrill, ctx, col);
    minGroundGap = Math.min(minGroundGap, st.y - heightAt(st.x, st.z));
    if (insideAnyBuildingBelowHeight(st.x, st.y, st.z)) violations++;
  }
  assert.equal(violations, 0, `entered building below height on ${violations} frames`);
  assert.ok(minGroundGap >= -1e-4, `never went below ground (minGap=${minGroundGap.toFixed(4)})`);

  // Also test full Quad -> climb over Morrill Hall -> bank -> dive toward Manzanita Lake flight arc!
  p.place(quad.x, quad.z, -Math.PI / 2);
  startFlight(st, p, ctx, col);
  let maxOverMorrill = 0;
  let passedMorrill = false;
  let reachedNearLake = false;
  for (let i = 0; i < 60 * 28; i++) {
    let yaw;
    let climb = false;
    let dive = false;
    let dash = false;
    if (!passedMorrill) {
      // Kick off from Quad and climb south over Morrill Hall
      yaw = Math.atan2(-((mz + 20) - st.z), mx - st.x);
      climb = st.y < morrill.top + 10;
      dash = st.y > morrill.eave + 2;
      if (st.z >= mz + 4) passedMorrill = true;
    } else if (Math.hypot(st.x - lake.x, st.z - lake.z) > 65) {
      // Bank west around Morrill Hall / bell cupola toward Manzanita Lake
      yaw = Math.atan2(-(lake.z - st.z), lake.x - st.x);
      dash = true;
    } else {
      // Dive gracefully down toward Manzanita Lake
      yaw = Math.atan2(-(lake.z - st.z), lake.x - st.x);
      dive = st.agl > 2.5;
    }
    stepFlight(st, 1 / 60, { moveX: 0, moveY: 1, analog: 1, climb, dive, dash }, yaw, ctx, col);
    assert.ok(st.y >= heightAt(st.x, st.z) - 1e-4, `frame ${i}: below ground`);
    assert.equal(insideAnyBuildingBelowHeight(st.x, st.y, st.z), null, `frame ${i}: inside building below height`);
    if (Collision.inside(morrill.fp, st.x, st.z)) maxOverMorrill = Math.max(maxOverMorrill, st.y);
    if (Math.hypot(st.x - lake.x, st.z - lake.z) < 40) reachedNearLake = true;
  }
  assert.ok(maxOverMorrill > morrill.eave, `flew cleanly over Morrill Hall (peak ${maxOverMorrill.toFixed(1)} m > eave ${morrill.eave.toFixed(1)} m)`);
  assert.equal(reachedNearLake, true, 'completed arc from Quad over Morrill Hall to Manzanita Lake');
});

test('broom collision stress: diving into steep terrain and 20 campus buildings never penetrates geometry or ground', () => {
  const sampleBuildings = world.buildings.filter((b) => b.campus && b.eave - b.base > 6).slice(0, 20);
  for (const b of sampleBuildings) {
    const [cx, cz] = centroid(b.fp);
    // Start 18 m south of building centroid at mid-wall height and dash + dive straight into it
    const st = createFlightState();
    st.x = cx;
    st.z = cz + 18;
    st.y = Math.max(heightAt(st.x, st.z) + 1, b.base + (b.eave - b.base) * 0.5);
    if (solidInBand(col, st.x, st.z, st.y + 0.05, st.y + FLY.BODY_H)) continue; // skip if starting point is inside another building
    st.heading = Math.PI / 2;
    st.grounded = false;

    for (let i = 0; i < 120; i++) {
      stepFlight(st, 0.05, { moveX: 0, moveY: 1, analog: 1, climb: false, dive: i > 40, dash: true }, Math.PI / 2, ctx, col);
      assert.ok(st.y >= heightAt(st.x, st.z) - 1e-4, `${b.id}: sank below ground at frame ${i}`);
      assert.equal(insideAnyBuildingBelowHeight(st.x, st.y, st.z), null, `${b.id}: entered building below height at frame ${i}`);
    }
  }
});

test('flying a broom earns what riding earned: 1 XP per 60 m (XP_RULES.mountedMetres); walking stays 1 per 25 m', () => {
  const prevAdd = globalThis.addEventListener;
  if (typeof globalThis.addEventListener !== 'function') globalThis.addEventListener = () => {};
  try {
    const prog = createProgress({ world, events: null }, []);
    const xpEvents = [];
    prog.on('xp', (e) => xpEvents.push(e));
    assert.equal(prog.rules.mountedMetres, 60);
    // fly 620 m horizontally at y = 80 in broom mode (2 m per frame, no teleport-sized hops)
    for (let i = 0; i <= 310; i++) prog.update(0.1, { x: 140 + i * 2, y: 80, z: 507, mode: 'broom' }, true);
    const flown = xpEvents.filter((e) => e.reason === 'distance').reduce((n, e) => n + e.amount, 0);
    assert.equal(flown, 10, `620 m on the broom is 10 XP, got ${flown}`);
    assert.deepEqual([...new Set(xpEvents.map((e) => e.reason))], ['distance'], 'half a minute of flying: distance XP only (no place is found from the broom, and the first minute on campus is not full yet)');
    // dismount and walk 104 m on foot -> 4 XP at the on-foot rate
    xpEvents.length = 0;
    for (let i = 0; i <= 52; i++) prog.update(0.1, { x: 200 + i * 2, y: 19, z: 507, mode: 'walk' }, true);
    const walked = xpEvents.filter((e) => e.reason === 'distance').reduce((n, e) => n + e.amount, 0);
    assert.equal(walked, 4, `104 m on foot is 4 XP, got ${walked}`);
  } finally {
    if (prevAdd === undefined) delete globalThis.addEventListener;
    else globalThis.addEventListener = prevAdd;
  }
});

test('a mid-air dismount over an undiscovered landmark does not find it until the player is on the ground', () => {
  const prevAdd = globalThis.addEventListener;
  if (typeof globalThis.addEventListener !== 'function') globalThis.addEventListener = () => {};
  try {
    const prog = createProgress({ world: { places: [], buildings: [] } }, [{ id: 'lm', x: 0, z: 0, r: 2 }]);
    prog.update(0.49, { mode: 'walk', x: 100, z: 0, grounded: true }, true); // 8 m since the last teleport, scan due
    prog.update(0.04, { mode: 'broom', x: 0, y: 120, z: 0, grounded: false }, true);
    prog.update(0.6, { mode: 'walk', x: 0, y: 119, z: 0, grounded: false }, true); // just dismounted, still falling
    assert.equal(prog.discovered.landmarks, 0, 'nothing is found from the air');
    prog.update(0.6, { mode: 'walk', x: 0, y: 19, z: 0, grounded: true }, true);
    assert.equal(prog.discovered.landmarks, 1, 'found once on the ground');
  } finally {
    if (prevAdd === undefined) delete globalThis.addEventListener;
    else globalThis.addEventListener = prevAdd;
  }
});

test('an unconfirmed mount (server applied it, replies lost on a congested socket) ends with the server off too', async () => {
  // Review of #116, finding 1. The force-dismount path of src/fly/index.js leaves 'unconfirmed' with a network
  // dismount (exitBroom without skipNet -> sync.onLocalChange(false)); this mirrors it against the real server module.
  const conn = { id: 1, phase: 'live', meta: {}, ws: { readyState: 1, bufferedAmount: 300000 } };
  const frames = [];
  let local = true;
  const fly = createFly({ conns: new Map([[1, conn]]), onTick: () => () => {}, send: () => true }, { BROOM_ENABLED: '1' });
  let sync = null;
  sync = createBroomSync({
    send: (on) => { frames.push(on); return fly.onMessage(conn, { t: 'broom', on }, 0); },
    isOnline: () => true,
    getSelfId: () => 1,
    getLocalFlying: () => local,
    onForceDismount: (reason) => { local = false; if (reason !== 'disabled') sync.onLocalChange(false, { immediate: true }); },
    ackTimeoutMs: 10, retryMs: 10, minSendGapMs: 0,
  });
  try {
    sync.onLocalChange(true);
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(local, false, 'the client gave up and dismounted');
    assert.ok(frames.includes(false), `the client told the server it is off (frames ${JSON.stringify(frames)})`);
    assert.equal(fly.isFlying(1), false, 'the server no longer has the player mounted');
  } finally {
    sync.dispose();
    fly.close();
  }
});

test('a teleport refused by the engine cooldown keeps the fall guard after a mid-air dismount (no talking while falling)', async () => {
  // Review of #116, round 2: the teleport wrapper used to clear the guard before the engine refused the jump.
  // src/fly/index.js imports its CSS; load it here with .css read as an empty module.
  const { register } = await import('node:module');
  register('data:text/javascript,' + encodeURIComponent("export async function load(url, c, next) { if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }; return next(url, c); }"));
  const THREE = await import('three');
  const prevWindow = globalThis.window;
  if (!globalThis.window) globalThis.window = new EventTarget();
  try {
    const { createFlySystem } = await import('./index.js');
    const player = new Controller(ctx, col);
    player.place(quad.x, quad.z, 0);
    let placed = 0;
    const keys = new Set();
    const engine = {
      ctx: { ...ctx, scene: new THREE.Scene(), nightFactor: 0 },
      player, collision: col, events: new EventTarget(), scene: new THREE.Scene(),
      camera: new THREE.PerspectiveCamera(60, 1, 0.1, 1000), avatar: { object: new THREE.Group() },
      net: { state: 'online', setBroom: () => true, selfId: 1 }, ui: { showToast() {} }, input: { keys }, playing: true,
      _lastTp: -1e9,
      teleport(x, z, heading) { // the engine's rule (src/engine/engine.js teleport): online, one teleport per 2.1 s
        const now = performance.now();
        if (this.net?.state === 'online' && now - (this._lastTp || -1e9) < 2100) return;
        this._lastTp = now; this.player.place(x, z, heading); placed++;
      },
      talk() { return { name: 'npc' }; },
      setLook() {}, step() {},
    };
    const fly = createFlySystem(engine, {});
    const input = { move: () => ({ x: 0, y: 0, analog: 0 }) };
    const climb = () => { keys.add('Space'); for (let i = 0; i < 80; i++) player.update(0.05, input, 0); keys.delete('Space'); };
    // 1. airborne, then a teleport inside the cooldown: dismounted in the air, not moved, still falling -> no talking
    player.setMode('broom'); climb();
    assert.equal(player.mode, 'broom');
    assert.ok(!player.grounded, 'airborne before the teleport');
    engine._lastTp = performance.now(); // a jump was just made
    engine.teleport(quad.x + 80, quad.z, 0);
    assert.equal(placed, 0, 'refused by the cooldown');
    assert.equal(player.mode, 'walk', 'dismounted by the teleport wrapper');
    assert.ok(!player.grounded, 'still in the air');
    assert.equal(engine.talk(), null, 'no talking while falling after a refused teleport');
    // 2. control: the same from the air with the cooldown over -> placed on the ground, talking works again
    player.setMode('broom'); climb();
    engine._lastTp = performance.now() - 2200;
    engine.teleport(quad.x + 40, quad.z, 0);
    assert.equal(placed, 1, 'accepted');
    assert.deepEqual(engine.talk(), { name: 'npc' }, 'placed: talking works');
    fly.dispose();
  } finally {
    if (prevWindow === undefined) delete globalThis.window; else globalThis.window = prevWindow;
  }
});

test('#112: taking the broom away gives the engine its own methods back, and leaves a later wrapper in place with the broom layer passing through', async () => {
  const { register } = await import('node:module');
  register('data:text/javascript,' + encodeURIComponent("export async function load(url, c, next) { if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }; return next(url, c); }"));
  const THREE = await import('three');
  const prevWindow = globalThis.window;
  if (!globalThis.window) globalThis.window = new EventTarget();
  try {
    const { createFlySystem } = await import('./index.js');
    const make = () => {
      const player = new Controller(ctx, col);
      player.place(quad.x, quad.z, 0);
      const seen = [];
      const engine = {
        ctx: { ...ctx, scene: new THREE.Scene(), nightFactor: 0 },
        player, collision: col, events: new EventTarget(), scene: new THREE.Scene(),
        camera: new THREE.PerspectiveCamera(60, 1, 0.1, 1000), avatar: { object: new THREE.Group() },
        net: { state: 'online', setBroom: () => true, selfId: 1, onCorrection: () => { seen.push('correction'); } },
        ui: { showToast() {} }, input: { keys: new Set() }, playing: true, _lastTp: -1e9,
        teleport(x, z, heading) { seen.push('teleport'); this._lastTp = performance.now(); this.player.place(x, z, heading); },
        talk() { seen.push('talk'); return { name: 'npc' }; },
        setLook() { seen.push('look'); }, step() {},
      };
      return { engine, player, seen };
    };
    // 1. nothing wrapped after the broom: every method is the engine's own again
    {
      const { engine, player } = make();
      const own = { teleport: engine.teleport, talk: engine.talk, setLook: engine.setLook, corr: engine.net.onCorrection, setMode: player.setMode, update: player.update };
      const fly = createFlySystem(engine, {});
      assert.notEqual(engine.teleport, own.teleport, 'wrapped while the broom is there');
      fly.dispose();
      assert.equal(engine.teleport, own.teleport); assert.equal(engine.talk, own.talk); assert.equal(engine.setLook, own.setLook);
      assert.equal(engine.net.onCorrection, own.corr); assert.equal(player.setMode, own.setMode); assert.equal(player.update, own.update);
    }
    // 2. another module wrapped all six methods after the broom: its wrappers stay, and calls pass cleanly through
    {
      const { engine, player, seen } = make();
      const origSetMode = player.setMode.bind(player);
      const origUpdate = player.update.bind(player);
      let updateUnderCount = 0;
      player.setMode = (m) => { seen.push('setMode:' + m); return origSetMode(m); };
      player.update = (dt, inp, yaw) => { updateUnderCount++; return origUpdate(dt, inp, yaw); };
      const fly = createFlySystem(engine, {});
      const later = [];
      let updateLaterCount = 0;
      const under = { teleport: engine.teleport, talk: engine.talk, setLook: engine.setLook, corr: engine.net.onCorrection, setMode: player.setMode, update: player.update };
      engine.teleport = (...a) => { later.push('teleport'); return under.teleport(...a); };
      engine.talk = () => { later.push('talk'); return under.talk(); };
      engine.setLook = (l) => { later.push('look'); return under.setLook(l); };
      engine.net.onCorrection = (x, y, z) => { later.push('correction'); return under.corr(x, y, z); };
      player.setMode = (m) => { later.push('setMode:' + m); return under.setMode(m); };
      player.update = (dt, inp, yaw) => { updateLaterCount++; return under.update(dt, inp, yaw); };
      const mine = { teleport: engine.teleport, talk: engine.talk, setLook: engine.setLook, corr: engine.net.onCorrection, setMode: player.setMode, update: player.update };
      player.setMode('broom');
      assert.equal(player.mode, 'broom');
      later.length = 0; seen.length = 0; updateLaterCount = 0; updateUnderCount = 0;
      fly.dispose();
      assert.equal(player.mode, 'walk', 'dismounted when the broom is taken away');
      assert.equal(player.grounded, false, 'dismounting from hover leaves the player in the air');
      assert.equal(engine.teleport, mine.teleport, 'the later teleport wrapper is not thrown away');
      assert.equal(engine.talk, mine.talk); assert.equal(engine.setLook, mine.setLook); assert.equal(engine.net.onCorrection, mine.corr);
      assert.equal(player.setMode, mine.setMode, 'the later setMode wrapper is not thrown away');
      assert.equal(player.update, mine.update, 'the later update wrapper is not thrown away');
      // through the later wrappers, through the disposed broom layer (pure pass-through), to the engine: no throw
      const idleInput = { move: () => ({ x: 0, y: 0, analog: 0 }), running: () => false, consumeJump: () => false };
      let iters = 0;
      for (; iters < 200 && !player.grounded; iters++) player.update(0.05, idleInput, 0);
      assert.ok(iters > 0 && player.grounded, `falling update ran ${iters} iterations and landed`);
      assert.equal(updateLaterCount, iters, 'later update wrapper saw every tick');
      assert.equal(updateUnderCount, iters, 'underlying update saw every tick through the disposed broom layer');
      player.setMode('broom');
      assert.notEqual(player.mode, 'broom', 'no broom after it was taken away (passed through to Controller)');
      engine.teleport(quad.x + 20, quad.z, 0);
      engine.setLook({ hairStyle: 'short' });
      engine.net.onCorrection(quad.x, 30, quad.z);
      assert.deepEqual(engine.talk(), { name: 'npc' }, 'talking works once the broom is gone');
      assert.deepEqual(later, ['setMode:broom', 'teleport', 'look', 'correction', 'talk']);
      assert.deepEqual(seen, ['setMode:broom', 'teleport', 'look', 'correction', 'talk'], 'each call reached the engine once');
    }
    // 3. a disposed broom layer chained above another broom layer never hijacks or swallows its calls
    {
      const { engine, player, seen } = make();
      const flyA = createFlySystem(engine, {});
      const flyB = createFlySystem(engine, {});
      const underSetMode = player.setMode, underUpdate = player.update, underTalk = engine.talk;
      player.setMode = (m) => underSetMode(m);
      player.update = (dt, inp, yaw) => underUpdate(dt, inp, yaw);
      engine.talk = () => underTalk();
      flyB.dispose(); // flyB stays in the chain beneath the later wrappers, above flyA
      player.setMode('broom');
      assert.equal(player.mode, 'broom', 'disposed flyB forwards setMode(broom) to flyA beneath it');
      // snap flyA to a distinct position far from flyB's stale (0, 0, 0) flight state, then tick update
      engine.net.onCorrection(quad.x + 15, 45, quad.z + 10);
      const idleInput = { move: () => ({ x: 0, y: 0, analog: 0 }), running: () => false, consumeJump: () => false };
      player.update(0.05, idleInput, 0);
      assert.ok(Math.abs(player.x - (quad.x + 15)) < 1 && Math.abs(player.y - 45) < 1, 'disposed flyB does not hijack flight update from flyA');
      player.setMode('walk');
      assert.equal(player.mode, 'walk', 'disposed flyB forwards setMode(walk) to flyA beneath it');
      engine.teleport(quad.x, quad.z, 0);
      assert.deepEqual(engine.talk(), { name: 'npc' }, 'talk passes through both layers on the ground');
      assert.ok(seen.includes('talk'));
      flyA.dispose();
    }
  } finally {
    if (prevWindow === undefined) delete globalThis.window; else globalThis.window = prevWindow;
  }
});

// ---- lane R (mmo2): the broom is the only ride ----
import { scarfColorsForLook, BROOM_CLOTHS } from './broom.js';

test('the hunt\'s three saddle cloths now dress the broom scarf; no cloth keeps the banner or silver-and-navy scarf', () => {
  assert.equal(BROOM_CLOTHS.length, 3);
  for (let i = 0; i < 3; i++) {
    const c = scarfColorsForLook({ saddle: i, banner: 2 });
    assert.equal(c.map.main, BROOM_CLOTHS[i].main);
    assert.equal(c.map.stripe, BROOM_CLOTHS[i].accent);
    assert.equal(c.map.fringe, BROOM_CLOTHS[i].trim);
  }
  assert.notEqual(scarfColorsForLook({ saddle: 0 }).key, scarfColorsForLook({ saddle: 1 }).key, 'each cloth is its own look');
  const none = scarfColorsForLook({ saddle: -1, banner: 2 });
  assert.ok(!none.key.startsWith('cloth'));
  assert.equal(scarfColorsForLook(null).key, scarfColorsForLook({ saddle: 7 }).key, 'an unknown cloth number is no cloth');
});

test('no text a player can read in the UI files tells them to ride a bike or a horse', () => {
  const FILES = ['src/ui/help.js', 'src/ui/quickbar.js', 'src/ui/touch.js', 'src/ui/hud.js', 'src/ui/loading.js', 'src/ui/about.js', 'src/ui/title.js',
    'src/ui/sheet.js', 'src/ui/modal.js', 'src/ui/calm/start.js', 'src/ui/fakenet.js', 'src/mmo/hud.js', 'src/mmo/index.js', 'src/fly/ui.js',
    'src/year/screens/september-text.js', 'src/year/screens/october-text.js', 'shared/hunt.js'];
  for (const f of FILES) {
    const src = fs.readFileSync(new URL('../../' + f, import.meta.url), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[\s;,{}()])\/\/.*$/gm, '$1');
    const hit = src.match(/.*\b(bikes?|biking|horses?|saddle cloths?)\b.*/i);
    assert.equal(hit, null, `${f} still says: ${hit && hit[0].trim().slice(0, 140)}`);
  }
});

test('an old link (?bike, ?horse) and the B and R keys cannot put the player on one: the engine reads neither', () => {
  const engine = fs.readFileSync(new URL('../engine/engine.js', import.meta.url), 'utf8');
  assert.ok(!/params\.has\('(bike|horse)'\)/.test(engine), 'engine.js still reads ?bike or ?horse');
  assert.ok(!/setMode\('(bike|horse)'\)/.test(engine));
  assert.ok(!/mode = 'bike'/.test(engine));
});

test('the broom is the only ride: bike and horse requests do nothing, and the broom is mounted and dismounted from every state', async () => {
  const { register } = await import('node:module');
  register('data:text/javascript,' + encodeURIComponent("export async function load(url, c, next) { if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }; return next(url, c); }"));
  const THREE = await import('three');
  const prevWindow = globalThis.window;
  if (!globalThis.window) globalThis.window = new EventTarget();
  try {
    const { createFlySystem } = await import('./index.js');
    const player = new Controller(ctx, col);
    player.place(quad.x, quad.z, 0);
    const keys = new Set();
    const modes = [];
    const events = new EventTarget();
    events.addEventListener('modechange', (e) => modes.push(e.detail.mode));
    let cancelled = 0;
    const engine = {
      ctx: { ...ctx, scene: new THREE.Scene(), nightFactor: 0 },
      player, collision: col, events, scene: new THREE.Scene(),
      camera: new THREE.PerspectiveCamera(60, 1, 0.1, 1000), avatar: { object: new THREE.Group() },
      net: null, ui: { showToast() {} }, input: { keys }, playing: true, teleport() {}, talk() { return null; }, setLook() {}, step() {},
    };
    const api = { snow: { cancelCharge() { cancelled++; } } };
    const fly = createFlySystem(engine, api);
    const mk = (extra = {}) => ({ move: () => ({ x: 0, y: 0, analog: 0 }), running: () => false, consumeJump: () => false, consumeBike: () => false, consumeHorse: () => false, ...extra });
    // 1. nothing puts the player on a bike or a horse, on foot or in the air
    for (const m of ['bike', 'horse', 'nonsense', 'run']) { player.setMode(m); assert.equal(player.mode, 'walk', `setMode(${m}) on foot`); }
    let presses = 2;
    player.update(0.05, mk({ consumeBike: () => presses-- > 0, consumeHorse: () => presses-- > 0 }), 0);
    assert.equal(player.mode, 'walk', 'B and R presses on foot do nothing');
    // 2. from a walk, a run, and with a snowball charge to cancel: the broom mounts and dismounts
    for (const running of [false, true]) {
      const before = cancelled;
      for (let i = 0; i < 20; i++) player.update(0.05, mk({ move: () => ({ x: 0, y: 1, analog: 1 }), running: () => running }), 0);
      assert.ok(player.speed > 1, `moving ${running ? 'running' : 'walking'}`);
      player.setMode('broom');
      assert.equal(player.mode, 'broom', `mounted from ${running ? 'a run' : 'a walk'}`);
      assert.equal(cancelled, before + 1, 'a snowball charge in progress is cancelled on mounting');
      for (let i = 0; i < 20; i++) player.update(0.05, mk({ move: () => ({ x: 0, y: 1, analog: 1 }) }), 0);
      // B and R in the air neither dismount nor change the ride
      presses = 4;
      player.update(0.05, mk({ consumeBike: () => presses-- > 0, consumeHorse: () => presses-- > 0 }), 0);
      assert.equal(player.mode, 'broom', 'B and R do not get a flying player off or onto anything');
      player.setMode('bike'); player.setMode('horse');
      assert.equal(player.mode, 'broom', "setMode('bike' | 'horse') leaves a flying player flying");
      player.setMode('walk');
      assert.equal(player.mode, 'walk', 'dismounted');
      for (let i = 0; i < 60; i++) player.update(0.05, mk(), 0);
    }
    assert.ok(!modes.includes('bike') && !modes.includes('horse'), `mode changes seen: ${modes.join(',')}`);
    assert.deepEqual([...new Set(modes)].sort(), ['broom', 'walk']);
    fly.dispose();
  } finally {
    if (prevWindow === undefined) delete globalThis.window; else globalThis.window = prevWindow;
  }
});

test('the broom cannot find places, and time on campus counts in the air as on foot (#112): touching a roof mounted, hovering, or flying right after a teleport', () => {
  const prevAdd = globalThis.addEventListener;
  if (typeof globalThis.addEventListener !== 'function') globalThis.addEventListener = () => {};
  try {
    const events = new EventTarget();
    const prog = createProgress({ world: { places: [], buildings: [] }, events }, [{ id: 'lm', kind: 'landmark', name: 'Roof', x: 0, z: 0, r: 5 }]);
    events.dispatchEvent(new Event('teleport')); // a search teleport: finding places needs 8 m on foot afterwards
    const ev = [];
    prog.on('xp', (e) => ev.push(e));
    // 1. hover for 130 s: two minutes on campus, as for a player standing on the ground, and nothing else
    for (let i = 0; i < 1300; i++) prog.update(0.1, { mode: 'broom', x: 300, y: 100, z: 300, grounded: false }, true);
    assert.equal(ev.filter((e) => e.reason === 'time').length, 2, 'two minutes of time on campus while hovering');
    assert.equal(ev.length, 2, 'and no other experience for hovering');
    assert.equal(prog.xp, 2 * prog.rules.perMinute);
    // 2. fly 40 m in the air, then skim a roof over the landmark with the broom reporting grounded: nothing is found
    for (let i = 0; i < 20; i++) prog.update(0.1, { mode: 'broom', x: 300 - 15 * i, y: 100, z: 300, grounded: false }, true);
    for (let i = 0; i < 20; i++) prog.update(0.1, { mode: 'broom', x: 0, y: 30, z: 0, grounded: true }, true);
    assert.equal(prog.discovered.landmarks, 0, 'a roof touched on the broom finds nothing');
    // 3. on foot the same spot needs a real walk first (the walk since the last teleport did not count flying metres)
    prog.update(0.6, { mode: 'walk', x: 0, y: 30, z: 0, grounded: true }, true);
    assert.equal(prog.discovered.landmarks, 0, 'no walk yet since the broom');
    for (let i = 0; i < 12; i++) prog.update(0.1, { mode: 'walk', x: i * 1.0 - 6, y: 30, z: 0, grounded: true }, true);
    for (let i = 0; i < 12; i++) prog.update(0.1, { mode: 'walk', x: 6 - i * 1.0, y: 30, z: 0, grounded: true }, true);
    assert.equal(prog.discovered.landmarks, 1, 'found on foot after walking');
  } finally {
    if (prevAdd === undefined) delete globalThis.addEventListener;
    else globalThis.addEventListener = prevAdd;
  }
});

test('XP earned while flying is saved every few seconds, not only when the player walks again', () => {
  const prevAdd = globalThis.addEventListener, prevLs = globalThis.localStorage;
  if (typeof globalThis.addEventListener !== 'function') globalThis.addEventListener = () => {};
  const store = new Map(); let writes = 0;
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => { writes++; store.set(k, String(v)); }, removeItem: (k) => store.delete(k) };
  try {
    const prog = createProgress({ world: { places: [], buildings: [] }, events: null }, []);
    for (let i = 0; i < 600; i++) prog.update(0.1, { mode: 'broom', x: 100 + i, y: 100, z: 300, grounded: false }, true); // 60 s, 600 m
    // 600 m at 1 XP per 60 m, and the minute on campus if the sixty seconds are full
    assert.ok(prog.xp >= 9 && prog.xp <= 12, `about 10 XP for 600 m (and 2 for the minute), got ${prog.xp}`);
    assert.ok(writes >= 1, `progress was saved during the flight (${writes} writes)`);
    const saved = JSON.parse(store.get("unr.progress.v1"));
    assert.equal(saved.xp >= 8, true, 'the saved XP is the flight XP');
    assert.equal(saved.minutes, 1, 'the flight minute on campus is saved in minutes');
  } finally {
    if (prevAdd === undefined) delete globalThis.addEventListener; else globalThis.addEventListener = prevAdd;
    if (prevLs === undefined) delete globalThis.localStorage; else globalThis.localStorage = prevLs;
  }
});

test('a right-drag turns the broom to face the camera; a click with no drag does not', () => {
  const heading = Math.PI / 2;
  assert.equal(faceCameraYaw(heading, 0.4, false), heading);
  assert.equal(faceCameraYaw(heading, Number.NaN, true), heading);
  assert.ok(Math.abs(faceCameraYaw(heading, -1.2, true) - (-1.2)) < 1e-9);
  assert.equal(flightLookYaw(0.3, heading, false), heading);
  assert.equal(flightLookYaw(0.3, heading, true), 0.3);
});

// ---- Broom Master (docs/designs/broom-master.md section 3.3): an upgraded broom's small speed and acceleration gains
import { MAX_LEVEL, SPEED_BONUS_MAX_PCT, accelMul as broomAccelMul, speedMul as broomSpeedMul } from '../../shared/broom.js';
import { MAX_ACCEL_MUL, MAX_SPEED_MUL } from './physics.js';
import { applyState as moverApply, createMover as moverCreate } from '../../server/core/movement.js';

/** Fly straight north from a hover over the Quad for `frames` at 60 fps; -> { st, top (the highest air speed), t90 (the frame 90% of the plain target was reached) }. */
function flyStraight(controls, frames = 900) {
  const st = createFlightState();
  startFlight(st, { x: 139.88, z: 507.26, y: heightAt(139.88, 507.26), heading: Math.PI / 2, speed: 0 }, ctx, col);
  for (let i = 0; i < 120; i++) stepFlight(st, 1 / 60, { moveX: 0, moveY: 0, analog: 0, climb: true }, Math.PI / 2, ctx, col);
  let top = 0, t90 = -1;
  const target = (controls.dash ? FLY.DASH_SPEED : FLY.CRUISE_SPEED) * 0.9;
  for (let i = 0; i < frames; i++) {
    stepFlight(st, 1 / 60, { moveX: 0, moveY: 1, analog: 1, climb: false, dive: false, ...controls }, Math.PI / 2, ctx, col);
    if (st.airSpeed > top) top = st.airSpeed;
    if (t90 < 0 && st.airSpeed >= target) t90 = i;
    assert.ok(st.airSpeed <= FLY.MAX_H_SPEED + 1e-9, `frame ${i}: ${st.airSpeed} over the hard cap`);
  }
  return { st, top, t90 };
}

test('Broom Master: a plain broom (no gains passed, or gains of 1) flies exactly as before', () => {
  for (const dash of [false, true]) {
    const a = flyStraight({ dash });
    const b = flyStraight({ dash, speedMul: 1, accelMul: 1 });
    const c = flyStraight({ dash, speedMul: broomSpeedMul(0), accelMul: broomAccelMul(0) });
    const d = flyStraight({ dash, speedMul: undefined, accelMul: NaN });
    assert.deepEqual(b.st, a.st);
    assert.deepEqual(c.st, a.st);
    assert.deepEqual(d.st, a.st);
    assert.ok(Math.abs(a.top - (dash ? FLY.DASH_SPEED : FLY.CRUISE_SPEED)) < 0.02, `plain top speed ${a.top}`);
  }
});

test('Broom Master: +9 adds 5% top speed and reaches speed sooner; no gain passes the hard cap, whatever is passed', () => {
  assert.equal(MAX_SPEED_MUL, 1 + SPEED_BONUS_MAX_PCT / 100);
  assert.equal(MAX_SPEED_MUL, broomSpeedMul(MAX_LEVEL));
  assert.equal(MAX_ACCEL_MUL, broomAccelMul(MAX_LEVEL));
  assert.ok(FLY.DASH_SPEED * MAX_SPEED_MUL <= FLY.MAX_H_SPEED && FLY.MAX_H_SPEED < MAX_SPEED);
  let prevTop = 0;
  for (let lv = 0; lv <= MAX_LEVEL; lv++) {
    const r = flyStraight({ dash: true, speedMul: broomSpeedMul(lv), accelMul: broomAccelMul(lv) });
    assert.ok(Math.abs(r.top - FLY.DASH_SPEED * broomSpeedMul(lv)) < 0.02, `+${lv}: top ${r.top}`);
    assert.ok(r.top >= prevTop - 1e-9, `+${lv} is never slower than +${lv - 1}`);
    prevTop = r.top;
  }
  const plain = flyStraight({ dash: true });
  const best = flyStraight({ dash: true, speedMul: broomSpeedMul(9), accelMul: broomAccelMul(9) });
  assert.ok(best.t90 < plain.t90, `+9 reaches 90% of dash speed sooner (${best.t90} vs ${plain.t90} frames)`);
  assert.ok(best.top <= FLY.DASH_SPEED * 1.05 + 1e-9 && best.top <= FLY.MAX_H_SPEED);
  // a caller that passes more than the rules give gets the rules' most, not more
  const over = flyStraight({ dash: true, speedMul: 3, accelMul: 50 });
  assert.deepEqual(over.st, best.st);
  // and less than 1 is a plain broom, never a slower one
  assert.deepEqual(flyStraight({ dash: true, speedMul: 0.2, accelMul: -4 }).st, plain.st);
  // a steep dive at +9 still stops at the cap
  const st = createFlightState();
  startFlight(st, { x: 139.88, z: 507.26, y: heightAt(139.88, 507.26), heading: Math.PI / 2, speed: 0 }, ctx, col);
  for (let i = 0; i < 400; i++) stepFlight(st, 1 / 60, { moveX: 0, moveY: 0, analog: 0, climb: true }, Math.PI / 2, ctx, col);
  let top = 0;
  for (let i = 0; i < 300; i++) {
    stepFlight(st, 1 / 60, { moveX: 0, moveY: 1, analog: 1, dive: true, dash: true, speedMul: broomSpeedMul(9), accelMul: broomAccelMul(9) }, Math.PI / 2, ctx, col);
    top = Math.max(top, st.airSpeed, Math.hypot(st.vx, st.vz));
  }
  assert.ok(top <= FLY.MAX_H_SPEED + 1e-9, `dive top ${top}`);
});

test('Broom Master: a +9 flight at full dash, sent at 10 Hz as the client sends it, is never corrected by the server\'s mover', () => {
  const st = createFlightState();
  startFlight(st, { x: 139.88, z: 507.26, y: heightAt(139.88, 507.26), heading: Math.PI / 2, speed: 0 }, ctx, col);
  const mv = moverCreate();
  let t = 5_000_000;
  moverApply(mv, { x: st.x, y: st.y, z: st.z }, t);
  let corrected = 0, sent = 0, fastest = 0, path = 0;
  // 60 s: dash in a wide circle over campus (so the flight stays inside the world), climbing and diving on the way
  for (let i = 0; i < 3600; i++) {
    const phase = Math.floor(i / 300) % 3;
    stepFlight(st, 1 / 60, {
      moveX: 0.18, moveY: 1, analog: 1, dash: true, climb: phase === 0, dive: phase === 2,
      speedMul: broomSpeedMul(9), accelMul: broomAccelMul(9),
    }, st.heading, ctx, col);
    fastest = Math.max(fastest, Math.hypot(st.vx, st.vz));
    path += Math.hypot(st.vx, st.vz) / 60;
    if (i % 6 === 5) {
      t += 100; sent++;
      if (moverApply(mv, { x: st.x, y: st.y, z: st.z }, t).corrected) corrected++;
    }
  }
  assert.equal(sent, 600);
  assert.ok(fastest > FLY.DASH_SPEED * 1.04, `the flight really was at +9 dash speed (fastest ${fastest.toFixed(2)} m/s)`);
  assert.ok(path > 800, `and really moved (${path.toFixed(0)} m in 60 s)`);
  assert.equal(corrected, 0);
});
