// Daily charm tests: all five rows of the storage table, point budget, Reno midnight turn-off, and disposal.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CHARM_POINT_COUNT, CHARM_STORAGE_KEY, charmActive, createCharm, rememberCharm } from './charm.js';

const DEC8_NOON = Date.UTC(2026, 11, 8, 20, 0, 0);          // 2026-12-08 12:00:00 Reno (PST)
const DEC8_LATE = Date.UTC(2026, 11, 9, 7, 59, 30);         // 2026-12-08 23:59:30 Reno (PST)
const DEC9_EARLY = Date.UTC(2026, 11, 9, 8, 0, 20);         // 2026-12-09 00:00:20 Reno (PST, 50s later)

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
  };
}

test('row 1: key equals today in Reno -> charm is on after reload, with one draw call of at most 24 points', () => {
  const storage = memoryStorage({ [CHARM_STORAGE_KEY]: '2026-12-08' });
  const scene = new THREE.Scene();
  assert.equal(charmActive(storage, () => DEC8_NOON), true);

  const charm = createCharm({ scene, storage, now: () => DEC8_NOON });
  assert.equal(charm.active, true);
  assert.equal(scene.children.length, 1);
  const pts = scene.children[0];
  assert.equal(pts.isPoints, true);
  assert.ok(pts.geometry.attributes.position.count > 0 && pts.geometry.attributes.position.count <= 24);
  assert.equal(pts.geometry.attributes.position.count, CHARM_POINT_COUNT);

  charm.update(0.05, { x: 10, y: 2, z: -5 });
  const arr = pts.geometry.attributes.position.array;
  for (let i = 0; i < CHARM_POINT_COUNT; i++) {
    assert.ok(Math.hypot(arr[i * 3] - 10, arr[i * 3 + 2] - (-5)) < 2, 'point starts near player heels');
    assert.ok(arr[i * 3 + 1] >= 2 && arr[i * 3 + 1] < 4, 'point sits near heel height');
  }

  charm.dispose();
  assert.equal(charm.active, false);
  assert.equal(scene.children.length, 0);
  assert.equal(storage.getItem(CHARM_STORAGE_KEY), '2026-12-08', 'dispose leaves storage untouched');
});

test('row 2: key missing, older, or not a date -> charm starts off with nothing built; grant turns it on', () => {
  for (const bad of [undefined, null, '', '2026-12-07', '2026-12-09', 'not-a-date', '2026-12-8', '2026-12-08T12:00:00Z']) {
    const storage = memoryStorage(bad === undefined ? {} : { [CHARM_STORAGE_KEY]: bad });
    assert.equal(charmActive(storage, () => DEC8_NOON), false, `expected off for ${String(bad)}`);
    const scene = new THREE.Scene();
    const charm = createCharm({ scene, storage, now: () => DEC8_NOON });
    assert.equal(charm.active, false);
    assert.equal(scene.children.length, 0, 'no Three.js points built while inactive');

    assert.equal(charm.grant(), true);
    assert.equal(charm.active, true);
    assert.equal(scene.children.length, 1);
    assert.equal(storage.getItem(CHARM_STORAGE_KEY), '2026-12-08', 'stores only YYYY-MM-DD');
    charm.dispose();
  }
});

test('row 3: storage throws on read or write -> charm works until page close with no error shown', () => {
  const throwRead = {
    getItem() { throw new Error('blocked read'); },
    setItem() {},
  };
  const throwWrite = {
    getItem() { return null; },
    setItem() { throw new Error('quota exceeded'); },
  };
  const throwBoth = {
    getItem() { throw new Error('blocked read'); },
    setItem() { throw new Error('blocked write'); },
  };

  assert.equal(charmActive(throwRead, () => DEC8_NOON), false);
  assert.equal(rememberCharm(throwWrite, () => DEC8_NOON), false);

  for (const broken of [throwRead, throwWrite, throwBoth]) {
    const scene = new THREE.Scene();
    let charm;
    assert.doesNotThrow(() => { charm = createCharm({ scene, storage: broken, now: () => DEC8_NOON }); });
    assert.equal(charm.active, false);
    assert.equal(scene.children.length, 0);

    assert.doesNotThrow(() => { charm.grant(); });
    assert.equal(charm.active, true);
    assert.equal(scene.children.length, 1);
    assert.doesNotThrow(() => { charm.update(0.05, { x: 1, y: 0, z: 2 }); });
    assert.equal(charm.active, true);

    charm.dispose();
    assert.equal(charm.active, false);
    assert.equal(scene.children.length, 0);
  }
});

test('row 4: Reno midnight passes with the page open -> charm turns off within one minute and leaves the key as is', () => {
  let clock = DEC8_LATE;
  const storage = memoryStorage();
  const scene = new THREE.Scene();
  const charm = createCharm({ scene, storage, now: () => clock });

  charm.grant();
  assert.equal(charm.active, true);
  assert.equal(scene.children.length, 1);
  assert.equal(storage.getItem(CHARM_STORAGE_KEY), '2026-12-08');

  // 50 seconds later: past Reno midnight (within one minute).
  clock = DEC9_EARLY;
  charm.update(0.05, { x: 4, y: 0, z: 5 });
  assert.equal(charm.active, false);
  assert.equal(scene.children.length, 0, 'points removed when midnight passes');
  assert.equal(storage.getItem(CHARM_STORAGE_KEY), '2026-12-08', 'key is left as is');

  // Reading again on the new day turns it back on and updates the date.
  charm.grant();
  assert.equal(charm.active, true);
  assert.equal(scene.children.length, 1);
  assert.equal(storage.getItem(CHARM_STORAGE_KEY), '2026-12-09');
  charm.dispose();
});

test('row 5: a different player on the same device sees the charm because the key stores only the Reno date', () => {
  const sharedStorage = memoryStorage();
  const first = createCharm({ scene: new THREE.Scene(), storage: sharedStorage, now: () => DEC8_NOON });
  first.grant();
  assert.deepEqual([...sharedStorage.map.entries()], [[CHARM_STORAGE_KEY, '2026-12-08']]);
  first.dispose();

  // Second session (another player signing in on the same browser that day): only the date is stored.
  const secondScene = new THREE.Scene();
  const second = createCharm({ scene: secondScene, storage: sharedStorage, now: () => DEC8_NOON });
  assert.equal(second.active, true);
  assert.equal(secondScene.children.length, 1);
  second.dispose();
});
