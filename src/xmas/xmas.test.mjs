// Comprehensive unit tests for Wave 3C PR C (VITE_XMAS: campus Christmas easter eggs).
// Run: node --test src/xmas/xmas.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { register } from 'node:module';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

import { renoMonthDay, isXmasWindow, xmasOn } from './switch.js';
import { resolveXmasPlacements, morrillRoofDeckY } from './placements.js';
import { createXmasSceneMeshes } from './geometry.js';
import { createAvatarScarfController, buildWearableScarfGeometry } from './scarf.js';
import { Collision } from '../engine/collision.js';
import { createProgress } from '../progress/index.js';
import { createAvatar, DEFAULT_LOOK } from '../avatar/index.js';
import { MORRILL_HALL_REAL } from '../real/landmarks/a/morrill-hall.js';

// Allow Node to import src/xmas/index.js which imports ./xmas.css for Vite bundling
register(
  'data:text/javascript,' +
    encodeURIComponent(
      "export async function load(url, ctx, next) { if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }; return next(url, ctx); }",
    ),
);

const world = JSON.parse(fs.readFileSync(new URL('../../public/data/world.json', import.meta.url), 'utf8'));

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    clear: () => { map.clear(); },
    _map: map,
  };
}

function distPointToRing(x, z, ring) {
  let minD = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, az] = ring[j];
    const [bx, bz] = ring[i];
    const dx = bx - ax;
    const dz = bz - az;
    const l2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
    const d = Math.hypot(ax + dx * t - x, az + dz * t - z);
    if (d < minD) minD = d;
  }
  return minD;
}

// ============================================================================
// 1. Reno timezone seasonal window & switch tests
// ============================================================================
test('switch: Reno timezone Dec 1 – Jan 6 exact PST midnight boundaries', () => {
  // PST is UTC-8 in Dec/Jan:
  // Nov 30 23:59:59 PST = Dec 1 07:59:59 UTC -> OFF
  const nov30Late = new Date('2026-12-01T07:59:59Z');
  assert.deepEqual(renoMonthDay(nov30Late), { year: 2026, month: 11, day: 30 });
  assert.equal(isXmasWindow(nov30Late), false);

  // Dec 1 00:00:00 PST = Dec 1 08:00:00 UTC -> ON
  const dec1Start = new Date('2026-12-01T08:00:00Z');
  assert.deepEqual(renoMonthDay(dec1Start), { year: 2026, month: 12, day: 1 });
  assert.equal(isXmasWindow(dec1Start), true);

  // Dec 25 midday PST -> ON
  assert.equal(isXmasWindow(new Date('2026-12-25T20:00:00Z')), true);

  // Dec 31 23:59:59 PST = Jan 1 07:59:59 UTC -> ON
  const dec31Late = new Date('2027-01-01T07:59:59Z');
  assert.deepEqual(renoMonthDay(dec31Late), { year: 2026, month: 12, day: 31 });
  assert.equal(isXmasWindow(dec31Late), true);

  // Jan 1 00:00:00 PST = Jan 1 08:00:00 UTC -> ON
  const jan1Start = new Date('2027-01-01T08:00:00Z');
  assert.deepEqual(renoMonthDay(jan1Start), { year: 2027, month: 1, day: 1 });
  assert.equal(isXmasWindow(jan1Start), true);

  // Jan 6 23:59:59 PST = Jan 7 07:59:59 UTC -> ON
  const jan6Late = new Date('2027-01-07T07:59:59Z');
  assert.deepEqual(renoMonthDay(jan6Late), { year: 2027, month: 1, day: 6 });
  assert.equal(isXmasWindow(jan6Late), true);

  // Jan 7 00:00:00 PST = Jan 7 08:00:00 UTC -> OFF
  const jan7Start = new Date('2027-01-07T08:00:00Z');
  assert.deepEqual(renoMonthDay(jan7Start), { year: 2027, month: 1, day: 7 });
  assert.equal(isXmasWindow(jan7Start), false);

  // Mid-summer -> OFF
  assert.equal(isXmasWindow(new Date('2026-07-04T19:00:00Z')), false);
});

test('switch: ?xmas overrides and buildOn=false always off', () => {
  const summer = new Date('2026-07-15T19:00:00Z');
  const dec25 = new Date('2026-12-25T20:00:00Z');

  // buildOn=false is ALWAYS off regardless of date or query params
  assert.equal(xmasOn({ buildOn: false, now: dec25 }), false);
  assert.equal(xmasOn({ buildOn: false, params: new URLSearchParams('xmas=1'), now: dec25 }), false);
  assert.equal(xmasOn({ buildOn: false, params: new URLSearchParams('xmas=on'), now: summer }), false);
  assert.equal(xmasOn({ buildOn: false, params: new URLSearchParams('xmas=true'), now: summer }), false);

  // buildOn=true respects seasonal window by default
  assert.equal(xmasOn({ buildOn: true, now: dec25 }), true);
  assert.equal(xmasOn({ buildOn: true, now: summer }), false);

  // ?xmas=1|on|true forces ON on any date
  for (const val of ['1', 'on', 'true', 'ON', 'True']) {
    assert.equal(xmasOn({ buildOn: true, params: new URLSearchParams(`xmas=${val}`), now: summer }), true, `?xmas=${val}`);
  }

  // ?xmas=0|off|false turns OFF even on Dec 25 for A/B comparison
  for (const val of ['0', 'off', 'false', 'OFF']) {
    assert.equal(xmasOn({ buildOn: true, params: new URLSearchParams(`xmas=${val}`), now: dec25 }), false, `?xmas=${val}`);
  }

  // Verify src/main.js gates lazy dynamic import strictly with import.meta.env.VITE_XMAS === '1'
  const mainSrc = fs.readFileSync(new URL('../main.js', import.meta.url), 'utf8');
  assert.match(mainSrc, /if\s*\(\s*import\.meta\.env\.VITE_XMAS\s*===\s*'1'\s*\)\s*await\s+import\('\.\/xmas\/index\.js'\)/);
});

// ============================================================================
// 2. Placement clearance against public/data/world.json & Morrill Hall roof
// ============================================================================
test('placements: ground props clear of water, buildings, roads, and spawn; reindeer flush on Morrill roof', () => {
  const placements = resolveXmasPlacements(world, { heightAt: () => 18.2 });
  const spawn = world.places.find((p) => p.name === 'The Quad');
  const morrill = world.buildings.find((b) => b.id === 'w354410145');
  assert.ok(spawn && morrill);

  const waterAreas = world.areas.filter((a) => a.kind === 'water' && a.ring?.length >= 3);
  const buildings = world.buildings.filter((b) => b.fp?.length >= 3);
  const roads = world.roads || [];

  for (const [label, pt] of [
    ['tree', placements.tree],
    ['snowman', placements.snowman],
    ['gift', placements.gift],
  ]) {
    // Outside every water polygon with >= 3 m margin
    for (const w of waterAreas) {
      const inWater = Collision.inside(w.ring, pt.x, pt.z) && !(w.holes || []).some((h) => Collision.inside(h, pt.x, pt.z));
      assert.equal(inWater, false, `${label} must not be inside water (${w.id})`);
      const dShore = distPointToRing(pt.x, pt.z, w.ring);
      assert.ok(dShore >= 3.0, `${label} too close to water edge (${dShore.toFixed(2)} m)`);
    }

    // Outside every building footprint with >= 4 m clearance
    for (const b of buildings) {
      assert.equal(Collision.inside(b.fp, pt.x, pt.z), false, `${label} must not be inside building ${b.id}`);
      const dBldg = distPointToRing(pt.x, pt.z, b.fp);
      assert.ok(dBldg >= 4.0, `${label} too close to building ${b.id} (${dBldg.toFixed(2)} m)`);
    }

    // Clear of roads/footways
    for (const r of roads) {
      const pts = r.pts || [];
      const hw = (r.w || 3) * 0.5;
      for (let i = 0; i + 1 < pts.length; i++) {
        const [ax, az] = pts[i];
        const [bx, bz] = pts[i + 1];
        const dx = bx - ax;
        const dz = bz - az;
        const l2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((pt.x - ax) * dx + (pt.z - az) * dz) / l2));
        const d = Math.hypot(ax + dx * t - pt.x, az + dz * t - pt.z);
        assert.ok(d >= hw + 2.0, `${label} overlaps road ${r.kind} (${d.toFixed(2)} m)`);
      }
    }
  }

  // Tree clear of Quad spawn (>= 12 m), clear of Quad snow forts/target snowmen (>= 12 m), and gift NOT right at spawn (>= 30 m)
  assert.ok(Math.hypot(placements.tree.x - spawn.x, placements.tree.z - spawn.z) >= 12.0, 'tree clear of spawn');
  for (const [sx, sz] of [[145.0, 521.5], [134.5, 518.5], [137.2, 517.8], [145.6, 523.4], [142.8, 529.8]]) {
    const dSnow = Math.hypot(placements.tree.x - sx, placements.tree.z - sz);
    assert.ok(dSnow >= 12.0, `tree too close to Quad snow arena (${dSnow.toFixed(2)} m)`);
  }
  assert.ok(Math.hypot(placements.gift.x - spawn.x, placements.gift.z - spawn.z) >= 30.0, 'gift discoverable away from spawn');

  // Tree and snowman provide valid cylinder colliders
  assert.equal(placements.tree.collider.type, 'cyl');
  assert.ok(placements.tree.collider.r >= 0.4 && placements.tree.collider.r <= 1.2);
  assert.equal(placements.snowman.collider.type, 'cyl');

  // Rooftop reindeer: strictly inside Morrill Hall footprint at exact upper mansard deck Y
  const rein = placements.reindeer;
  assert.equal(Collision.inside(morrill.fp, rein.x, rein.z), true, 'reindeer inside Morrill Hall footprint');
  assert.ok(rein.y > morrill.base + 12 && rein.y < morrill.top, `reindeer Y=${rein.y} within roof band`);

  // Cross-check exact roof deck Y against built MORRILL_HALL_REAL geometry via downward raycast
  const byId = new Map(world.buildings.map((b) => [b.id, b]));
  const morrillGroup = MORRILL_HALL_REAL.build({
    world,
    quality: 'high',
    building: (id) => byId.get(id) || null,
    heightAt: () => morrill.base,
    addCollider: () => {},
  });
  morrillGroup.updateMatrixWorld(true);
  const ray = new THREE.Raycaster(new THREE.Vector3(rein.x, 60, rein.z), new THREE.Vector3(0, -1, 0));
  const hit = ray.intersectObject(morrillGroup, true)[0];
  assert.ok(hit, 'reindeer sits above Morrill Hall roof surface');
  assert.ok(Math.abs(hit.point.y - rein.y) < 0.015, `reindeer Y=${rein.y} matches actual roof surface ${hit.point.y.toFixed(4)}`);
  assert.equal(rein.y, morrillRoofDeckY(morrill));
});

// ============================================================================
// 3. Geometry, draw-call, triangle, shadow, and zero-PointLight budgets
// ============================================================================
test('geometry budget: <= 6 draw calls, <= 6000 triangles, 0 PointLights, 0 shadows on low quality', () => {
  const placements = resolveXmasPlacements(world, { heightAt: () => 18.2 });
  const visuals = createXmasSceneMeshes(placements, { quality: 'high' });
  const scarfGeo = buildWearableScarfGeometry();
  const scarfTris = Math.round(scarfGeo.getAttribute('position').count / 3);
  scarfGeo.dispose();

  const totalDraws = visuals.drawCalls + 1; // 3 static + 1 dynamic gift lid + 1 avatar scarf
  const totalTris = visuals.triangles + scarfTris;
  assert.ok(totalDraws <= 6, `drawCalls ${totalDraws} must be <= 6`);
  assert.ok(totalTris <= 6000, `triangles ${totalTris} must be <= 6000`);
  assert.equal(visuals.pointLights, 0);

  // Confirm ZERO lights of any kind in the scene subtree
  let lightCount = 0;
  visuals.root.traverse((o) => {
    if (o.isLight || o.isPointLight) lightCount++;
  });
  assert.equal(lightCount, 0, 'xmas root must contain zero PointLights/Lights');

  // High quality: matte + gift lid cast shadows; lights never cast shadows
  assert.equal(visuals.matteMesh.castShadow, true);
  assert.equal(visuals.lightsMesh.castShadow, false);

  // Low quality (phone): ZERO xmas meshes cast shadows
  visuals.applyQuality('low');
  for (const m of visuals.allMeshes) {
    assert.equal(m.castShadow, false, `${m.name} must not cast shadows on low quality`);
  }

  visuals.dispose();
});

// ============================================================================
// 4. Wearable scarf mounts cleanly on both classic and async real bodies
// ============================================================================
test('wearable scarf: mounts cleanly on classic avatar and async real Rocketbox body without floating/crashing', async () => {
  // Case A: Classic avatar
  const classicAvatar = createAvatar({ scene: new THREE.Scene() }, DEFAULT_LOOK);
  const classicScarf = createAvatarScarfController({ avatar: classicAvatar });
  classicScarf.setEquipped(true);
  assert.equal(classicScarf.mounted, true);
  classicAvatar.object.updateMatrixWorld(true);
  const cPos = classicScarf.mesh.getWorldPosition(new THREE.Vector3());
  assert.ok(cPos.y > 1.32 && cPos.y < 1.50, `classic scarf sits at neck height (y=${cPos.y.toFixed(3)})`);
  classicScarf.dispose();
  classicAvatar.dispose();

  // Case B: Async RealAvatar (person() starts null, then loads f01.glb)
  let currentPerson = null;
  const realObj = new THREE.Group();
  realObj.userData.realPeople = { person: () => currentPerson };
  const realScarf = createAvatarScarfController({ avatar: { object: realObj } });

  // Equipping before body finishes loading must NOT throw or mount floating at origin
  realScarf.setEquipped(true);
  assert.equal(realScarf.mounted, false);
  assert.equal(realScarf.sync(), false);

  // Load real f01.glb and verify scale === 1 in world space and collarbone height
  const loader = new GLTFLoader();
  const buf = fs.readFileSync(new URL('../../public/real/people/f01.glb', import.meta.url));
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const gltf = await new Promise((res, rej) => loader.parse(ab, '', res, rej));
  const personObj = new THREE.Group();
  const rig = gltf.scene;
  rig.rotation.y = Math.PI;
  personObj.add(rig);
  let lod0 = null;
  rig.traverse((o) => { if (o.isSkinnedMesh && (!lod0 || o.name.startsWith('lod0'))) lod0 = o; });
  currentPerson = {
    object: personObj,
    rig,
    lod0,
    meshes: [lod0],
    bones: {
      spine2: rig.getObjectByName('Bip01_Spine2'),
      neck: rig.getObjectByName('Bip01_Neck'),
      head: rig.getObjectByName('Bip01_Head'),
    },
  };
  realObj.add(personObj);

  assert.equal(realScarf.sync(), true);
  assert.equal(realScarf.mounted, true);
  realObj.updateMatrixWorld(true);
  const rPos = realScarf.mesh.getWorldPosition(new THREE.Vector3());
  const rScale = realScarf.mesh.getWorldScale(new THREE.Vector3());
  const neckPos = currentPerson.bones.neck.getWorldPosition(new THREE.Vector3());
  assert.ok(Math.abs(rPos.y - neckPos.y) < 0.05, `real scarf y=${rPos.y.toFixed(3)} tracks neck y=${neckPos.y.toFixed(3)}`);
  assert.ok(Math.abs(rScale.x - 1) < 0.02 && Math.abs(rScale.y - 1) < 0.02, `world scale ~1 (got ${rScale.toArray()})`);
  realScarf.dispose();
});

// ============================================================================
// 5. End-to-end installXmas: gift cosmetic idempotency, reindeer broom-only discovery,
//    Clara secret line idempotency, and ?xmas=0 clean no-op
// ============================================================================
test('installXmas: gift cosmetic + localStorage idempotency, Clara NPC line idempotency, broom-only reindeer, and ?xmas=0 off', async () => {
  const xmasMod = await import('./index.js');
  const { installXmas, attachClaraHolidayLine, CLARA_XMAS_LINE, GIFT_STORAGE_KEY, REINDEER_STORAGE_KEY } = xmasMod;

  const storage = makeMemoryStorage();
  const makeMockEnv = () => {
    const events = new EventTarget();
    const scene = new THREE.Scene();
    const collision = new Collision();
    const avatar = createAvatar({ scene }, DEFAULT_LOOK);
    scene.add(avatar.object);
    const claraRecord = {
      id: 'morrill-tour-guide',
      name: 'Clara',
      role: 'tour guide',
      lines: [
        'Welcome to Morrill Hall!',
        'Originally it housed the entire university.',
        'Head straight north up the tree-lined Quad.',
      ],
    };
    const npcs = {
      talkablePlace: (name) => (name === 'Clara' ? { x: 153.6, z: 576.9, homeX: 153.6, homeZ: 576.9, heading: 1.7 } : null),
      talkableNear: (x, z, r) => (Math.hypot(x - 153.6, z - 576.9) <= r ? claraRecord : null),
    };
    const progress = createProgress(
      { world, events },
      [],
      { storage, locks: null, on: () => {}, hidden: () => false },
    );
    const toasts = [];
    const ui = { showToast: (msg) => toasts.push(msg) };
    const player = { x: 139.88, y: 18.4, z: 507.26, mode: 'walk' };
    const engine = {
      scene,
      world,
      collision,
      avatar,
      npcs,
      progress,
      player,
      events,
      playing: true,
      quality: 'high',
      skin: 'real',
      nightFactor: 0,
      ctx: { heightAt: () => 18.2 },
      step() {},
    };
    return { engine, ui, toasts, claraRecord, progress };
  };

  // ?xmas=0 must return null, add 0 objects to scene, and NOT touch Clara
  {
    const { engine, ui, claraRecord } = makeMockEnv();
    const res = installXmas(engine, {}, ui, null, new URLSearchParams('xmas=0'), { storage });
    assert.equal(res, null);
    assert.equal(engine.scene.getObjectByName('xmas:root'), undefined);
    assert.equal(claraRecord.lines.includes(CLARA_XMAS_LINE), false);
    engine.avatar.dispose();
  }

  // First visit with ?xmas=1
  {
    const { engine, ui, toasts, claraRecord, progress } = makeMockEnv();
    const inst = installXmas(engine, {}, ui, null, new URLSearchParams('xmas=1'), { storage });
    assert.ok(inst && inst.handle.active);
    assert.equal(inst.handle.npcLineAdded, true);
    assert.equal(claraRecord.lines.length, 4);
    assert.equal(claraRecord.lines[3], CLARA_XMAS_LINE);

    // Calling attachClaraHolidayLine again is strictly idempotent
    assert.equal(attachClaraHolidayLine(engine.npcs), true);
    assert.equal(claraRecord.lines.length, 4);

    // Gift box reward: once-per-player wearable Festive Winter Scarf cosmetic + localStorage (no phantom local XP mutation)
    assert.equal(inst.handle.giftClaimed, false);
    assert.equal(inst.handle.scarfEquipped, false);
    const lvBefore = progress.level;
    const xpBefore = progress.xp;

    assert.equal(inst.handle.openGift(), true);
    assert.equal(inst.handle.giftClaimed, true);
    assert.equal(inst.handle.scarfEquipped, true);
    assert.equal(storage.getItem(GIFT_STORAGE_KEY), '1');
    assert.equal(progress.level, lvBefore, 'does not create phantom client-only XP');
    assert.equal(progress.xp, xpBefore);
    assert.ok(toasts.some((t) => /Holiday Gift opened! Festive Winter Scarf unlocked/i.test(t)));

    // Second openGift() in same session is a strict no-op (no duplicate toast)
    const toastCountAfterGift = toasts.length;
    assert.equal(inst.handle.openGift(), false);
    assert.equal(toasts.length, toastCountAfterGift);

    // Draw calls & triangles within strict budget with scarf mounted
    assert.ok(inst.handle.drawCalls <= 6, `drawCalls=${inst.handle.drawCalls}`);
    assert.ok(inst.handle.triangles <= 6000, `triangles=${inst.handle.triangles}`);
    assert.equal(inst.handle.stats.pointLights, 0);

    // Rooftop reindeer: walking underneath on foot does NOT trigger discovery
    const r = inst.handle.placements.reindeer;
    engine.player.x = r.x;
    engine.player.y = 18.2;
    engine.player.z = r.z;
    engine.player.mode = 'walk';
    engine.step(0.016);
    assert.equal(inst.handle.reindeerSpotted, false);

    // Flying overhead on broom triggers discovery toast once
    engine.player.mode = 'broom';
    engine.player.y = r.y + 4.0;
    engine.step(0.016);
    assert.equal(inst.handle.reindeerSpotted, true);
    assert.equal(storage.getItem(REINDEER_STORAGE_KEY), '1');
    assert.ok(toasts.some((t) => t === 'You spotted the rooftop visitor!'));
    const toastCount = toasts.length;
    engine.step(0.016);
    assert.equal(toasts.length, toastCount, 'reindeer toast fires only once');

    // Low quality turns off all xmas castShadow
    engine.quality = 'low';
    engine.events.dispatchEvent(new CustomEvent('quality', { detail: { quality: 'low' } }));
    assert.equal(inst.handle.stats.shadowCasters, 0);

    inst.dispose();
    assert.equal(inst.handle.active, false);
    assert.equal(engine.scene.getObjectByName('xmas:root'), undefined);
    engine.avatar.dispose();
  }

  // Simulated reload with same localStorage: gift stays claimed, scarf stays equipped, zero duplicate XP!
  {
    const { engine, ui, progress } = makeMockEnv();
    const lvReload = progress.level;
    const xpReload = progress.xp;
    const inst2 = installXmas(engine, {}, ui, null, new URLSearchParams('xmas=1'), { storage });
    assert.equal(inst2.handle.giftClaimed, true);
    assert.equal(inst2.handle.scarfEquipped, true);
    assert.equal(inst2.handle.reindeerSpotted, true);
    assert.equal(inst2.handle.openGift(), false);
    assert.equal(progress.level, lvReload);
    assert.equal(progress.xp, xpReload);
    inst2.dispose();
    engine.avatar.dispose();
  }
});
