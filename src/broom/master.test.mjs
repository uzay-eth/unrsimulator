// Unit tests for the Broom Master NPC, his workbench stall, talk hooks, and Quad placement.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createBroomMaster, MASTER_SPOT, MASTER_NAME } from './npc.js';
import { createBroomStall } from './stall.js';

const QUAD_CENTER = { x: 139.88, z: 507.26 };
const SNOW_FORTS = [
  { id: 'fort-south', x: 145.0, z: 521.5 },
  { id: 'fort-west', x: 134.5, z: 518.5 },
];
const SNOWMEN = [
  { id: 'snowman-near', x: 137.2, z: 517.8 },
  { id: 'snowman-fort', x: 145.6, z: 523.4 },
  { id: 'snowman-far', x: 142.8, z: 529.8 },
];

function makeMockEngine({ otherNpcs = [] } = {}) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.3, 1000);
  camera.position.set(MASTER_SPOT.x - 4, 20, MASTER_SPOT.z + 6);
  camera.lookAt(MASTER_SPOT.x, 19.5, MASTER_SPOT.z);
  camera.updateMatrixWorld(true);

  const player = { x: MASTER_SPOT.x - 2, y: 18.4, z: MASTER_SPOT.z + 2, mode: 'walk' };
  const baseTags = otherNpcs.map((n) => ({
    id: n.id,
    name: n.name,
    role: n.role || 'guide',
    level: n.level ?? 10,
    x: n.x,
    y: 20.5,
    z: n.z,
    lines: n.lines || ['Hello!'],
  }));

  const origTalkables = () => baseTags;
  const origTalkableNear = (px, pz, radius = 3.5) => {
    let best = null;
    let bestD = radius;
    for (const n of otherNpcs) {
      const d = Math.hypot(n.x - px, n.z - pz);
      if (d <= bestD) {
        bestD = d;
        best = { id: n.id, name: n.name, role: n.role || 'guide', lines: n.lines || ['Hello!'] };
      }
    }
    return best;
  };
  const origTalkablePlace = (idOrName) => {
    const n = otherNpcs.find((o) => o.id === idOrName || o.name === idOrName);
    return n ? { x: n.x, z: n.z, homeX: n.x, homeZ: n.z, heading: 0 } : null;
  };
  const origUpdate = () => {};

  const shownDialogues = [];
  const origShowDialogue = (npc) => {
    shownDialogues.push(npc);
  };

  const ctx = {
    THREE,
    scene,
    camera,
    world: { areas: [] },
    heightAt: () => 18.4,
    waterAt: () => false,
    nightFactor: () => 0,
    findPlace: (name) => (name === 'The Quad' ? { name: 'The Quad', x: QUAD_CENTER.x, z: QUAD_CENTER.z } : null),
    getPlayer: () => player,
  };

  const engine = {
    ctx,
    scene,
    camera,
    player,
    nightFactor: 0,
    npcs: {
      talkables: origTalkables,
      talkableNear: origTalkableNear,
      talkablePlace: origTalkablePlace,
      update: origUpdate,
    },
    ui: {
      showDialogue: origShowDialogue,
    },
    talk() {
      const p = this.player;
      if (p && (p.mode === 'broom' || p.mode === 'horse' || p.mode === 'bike')) return null;
      const npc = this.npcs?.talkableNear(p.x, p.z, 3.5);
      if (npc) this.ui?.showDialogue?.(npc);
      return npc;
    },
  };

  return {
    engine,
    scene,
    camera,
    player,
    baseTags,
    shownDialogues,
    orig: {
      talkables: origTalkables,
      talkableNear: origTalkableNear,
      talkablePlace: origTalkablePlace,
      update: origUpdate,
      showDialogue: origShowDialogue,
    },
  };
}

describe('MASTER_SPOT placement', () => {
  it('names the NPC "Broom Master" and places him within 25 m of the Quad centre and >= 8 m from both forts and snowmen', () => {
    assert.equal(MASTER_NAME, 'Broom Master');
    assert.ok(Number.isFinite(MASTER_SPOT.x));
    assert.ok(Number.isFinite(MASTER_SPOT.z));
    assert.ok(Number.isFinite(MASTER_SPOT.heading));

    const dQuad = Math.hypot(MASTER_SPOT.x - QUAD_CENTER.x, MASTER_SPOT.z - QUAD_CENTER.z);
    assert.ok(dQuad <= 25, `MASTER_SPOT must be within 25 m of Quad centre (got ${dQuad.toFixed(2)} m)`);

    for (const fort of SNOW_FORTS) {
      const d = Math.hypot(MASTER_SPOT.x - fort.x, MASTER_SPOT.z - fort.z);
      assert.ok(d >= 8, `MASTER_SPOT must be >= 8 m from ${fort.id} (got ${d.toFixed(2)} m)`);
    }
    for (const sm of SNOWMEN) {
      const d = Math.hypot(MASTER_SPOT.x - sm.x, MASTER_SPOT.z - sm.z);
      assert.ok(d >= 8, `MASTER_SPOT must be >= 8 m from ${sm.id} (got ${d.toFixed(2)} m)`);
    }
  });
});

describe('createBroomStall budget and disposal', () => {
  it('builds at most 3 meshes, under 3,000 triangles, zero lights, zero shadow casters, and disposes cleanly', () => {
    const scene = new THREE.Scene();
    const stall = createBroomStall({
      ctx: { scene, heightAt: () => 18.4, nightFactor: () => 0 },
      x: MASTER_SPOT.x,
      z: MASTER_SPOT.z,
      heading: MASTER_SPOT.heading,
    });

    assert.equal(stall.group.parent, scene);

    let meshCount = 0;
    let triCount = 0;
    let lightCount = 0;
    let shadowCasterCount = 0;
    stall.group.traverse((obj) => {
      if (obj.isLight) lightCount++;
      if (obj.isMesh) {
        meshCount++;
        if (obj.castShadow) shadowCasterCount++;
        const idx = obj.geometry.getIndex();
        const tris = idx ? idx.count / 3 : obj.geometry.getAttribute('position').count / 3;
        triCount += tris;
      }
    });

    assert.ok(meshCount >= 1 && meshCount <= 3, `expected 1..3 meshes, got ${meshCount}`);
    assert.ok(triCount > 0 && triCount < 3000, `expected < 3000 triangles, got ${triCount}`);
    assert.equal(lightCount, 0, 'stall must not add any lights');
    assert.equal(shadowCasterCount, 0, 'stall must not cast shadows');

    // Distance culling beyond 175 m
    const farCam = new THREE.PerspectiveCamera(60, 16 / 9, 0.3, 1000);
    farCam.position.set(MASTER_SPOT.x + 250, 25, MASTER_SPOT.z);
    farCam.lookAt(MASTER_SPOT.x, 19, MASTER_SPOT.z);
    farCam.updateMatrixWorld(true);
    stall.update(0.016, farCam);
    assert.equal(stall.group.visible, false);

    // Visible when near and inside frustum
    const nearCam = new THREE.PerspectiveCamera(60, 16 / 9, 0.3, 1000);
    nearCam.position.set(MASTER_SPOT.x - 5, 21, MASTER_SPOT.z + 6);
    nearCam.lookAt(MASTER_SPOT.x, 19.5, MASTER_SPOT.z);
    nearCam.updateMatrixWorld(true);
    stall.update(0.016, nearCam);
    assert.equal(stall.group.visible, true);

    stall.dispose();
    assert.equal(stall.group.parent, null);
  });
});

describe('createBroomMaster visibility, talking, nearer-NPC rule, and disposal', () => {
  it('starts hidden with zero scene objects, does not wrap engine.npcs.update, and passes talk calls straight through while hidden', () => {
    const clara = { id: 'morrill-tour-guide', name: 'Clara', role: 'tour guide', x: MASTER_SPOT.x + 1, z: MASTER_SPOT.z };
    const { engine, scene, baseTags, shownDialogues, orig } = makeMockEngine({ otherNpcs: [clara] });

    let talks = 0;
    const bm = createBroomMaster({ engine, api: {}, onTalk: () => { talks++; } });

    // Nothing created or added to scene before first setVisible(true)
    assert.equal(scene.children.length, 0);
    // Lead calls bm.update(dt) directly; engine.npcs.update must NOT be wrapped
    assert.equal(engine.npcs.update, orig.update);

    // While hidden, talkables / talkableNear / talkablePlace pass straight through unchanged
    assert.strictEqual(engine.npcs.talkables(), baseTags);
    const near = engine.npcs.talkableNear(MASTER_SPOT.x, MASTER_SPOT.z, 3.5);
    assert.equal(near?.id, 'morrill-tour-guide');
    assert.equal(engine.npcs.talkablePlace(MASTER_NAME), null);

    // update(dt) while hidden returns immediately without building anything
    bm.update(0.016);
    assert.equal(scene.children.length, 0);

    // Talking while hidden does not trigger onTalk; normal dialogue passes through for Clara
    engine.player.x = MASTER_SPOT.x + 0.5;
    engine.player.z = MASTER_SPOT.z;
    engine.talk();
    assert.equal(talks, 0);
    assert.equal(shownDialogues.length, 1);
    assert.equal(shownDialogues[0].name, 'Clara');

    bm.dispose();
  });

  it('adds avatar and stall on setVisible(true), removes both on setVisible(false), and enforces the nearer-NPC rule', () => {
    const other = { id: 'other-npc', name: 'Devon', role: 'student', x: MASTER_SPOT.x + 3.0, z: MASTER_SPOT.z };
    const { engine, scene, baseTags } = makeMockEngine({ otherNpcs: [other] });

    const bm = createBroomMaster({ engine, api: {}, onTalk: () => {} });
    bm.setVisible(true);

    // Both avatar and stall added to scene
    assert.equal(scene.children.length, 2);
    assert.equal(bm.pos.x, MASTER_SPOT.x);
    assert.equal(bm.pos.z, MASTER_SPOT.z);
    assert.equal(bm.pos.y, 18.4);

    // Appears in talkables and talkablePlace
    const tags = engine.npcs.talkables();
    assert.equal(tags.length, baseTags.length + 1);
    assert.equal(tags.some((t) => t.name === MASTER_NAME), true);
    const place = engine.npcs.talkablePlace(MASTER_NAME);
    assert.ok(place && place.x === MASTER_SPOT.x && place.z === MASTER_SPOT.z);

    // Player closer to Master (0.6 m) than Devon (2.4 m) -> Master wins
    const nearMaster = engine.npcs.talkableNear(MASTER_SPOT.x + 0.6, MASTER_SPOT.z, 3.5);
    assert.equal(nearMaster?.name, MASTER_NAME);

    // Player closer to Devon (0.5 m) than Master (2.5 m) -> Devon wins
    const nearOther = engine.npcs.talkableNear(MASTER_SPOT.x + 2.5, MASTER_SPOT.z, 3.5);
    assert.equal(nearOther?.name, 'Devon');

    // Out of talk range (> 3.5 m from both) -> null
    assert.equal(engine.npcs.talkableNear(MASTER_SPOT.x - 10, MASTER_SPOT.z, 3.5), null);

    // setVisible(false) removes both from scene and talk lists at once
    bm.setVisible(false);
    assert.equal(scene.children.length, 0);
    assert.strictEqual(engine.npcs.talkables(), baseTags);
    assert.equal(engine.npcs.talkableNear(MASTER_SPOT.x - 1.0, MASTER_SPOT.z, 3.5), null);
    assert.equal(engine.npcs.talkableNear(MASTER_SPOT.x, MASTER_SPOT.z, 3.5)?.name, 'Devon');
    assert.equal(engine.npcs.talkablePlace(MASTER_NAME), null);

    // setVisible(true) brings the existing objects back cleanly without duplicating
    bm.setVisible(true);
    assert.equal(scene.children.length, 2);

    bm.dispose();
    assert.equal(scene.children.length, 0);
  });

  it('calls onTalk exactly once per talk without opening generic dialogue, and blocks talking while flying', () => {
    const { engine, shownDialogues } = makeMockEngine();
    let talks = 0;
    const bm = createBroomMaster({ engine, api: {}, onTalk: () => { talks++; } });
    bm.setVisible(true);

    engine.player.x = MASTER_SPOT.x - 1.2;
    engine.player.z = MASTER_SPOT.z + 1.0;
    engine.player.mode = 'walk';

    engine.talk();
    assert.equal(talks, 1);
    assert.equal(shownDialogues.length, 0, 'generic dialogue must not open for the Broom Master');

    // Second separate press triggers onTalk once more
    engine.talk();
    assert.equal(talks, 2);
    assert.equal(shownDialogues.length, 0);

    // Flying player cannot talk
    engine.player.mode = 'broom';
    engine.talk();
    assert.equal(talks, 2);
    assert.equal(shownDialogues.length, 0);

    // Hidden Master cannot be talked to
    engine.player.mode = 'walk';
    bm.setVisible(false);
    engine.talk();
    assert.equal(talks, 2);

    bm.dispose();
  });

  it('restores wrapped engine methods on dispose, and does not clobber later wrappers', () => {
    const { engine, orig } = makeMockEngine();
    const bm = createBroomMaster({ engine, api: {}, onTalk: () => {} });
    bm.setVisible(true);

    assert.notEqual(engine.npcs.talkables, orig.talkables);
    assert.notEqual(engine.npcs.talkableNear, orig.talkableNear);
    assert.notEqual(engine.npcs.talkablePlace, orig.talkablePlace);
    assert.notEqual(engine.ui.showDialogue, orig.showDialogue);

    bm.dispose();

    assert.strictEqual(engine.npcs.talkables, orig.talkables);
    assert.strictEqual(engine.npcs.talkableNear, orig.talkableNear);
    assert.strictEqual(engine.npcs.talkablePlace, orig.talkablePlace);
    assert.strictEqual(engine.ui.showDialogue, orig.showDialogue);

    // Case 2: another module wraps after createBroomMaster
    const bm2 = createBroomMaster({ engine, api: {}, onTalk: () => { throw new Error('must not fire after dispose'); } });
    bm2.setVisible(true);
    const afterTalkables = () => [...bm2Talkables()];
    const bm2Talkables = engine.npcs.talkables;
    engine.npcs.talkables = afterTalkables;

    bm2.dispose();
    // Later wrapper stays intact and our disposed wrapper passes straight through
    assert.strictEqual(engine.npcs.talkables, afterTalkables);
    assert.deepEqual(engine.npcs.talkables(), orig.talkables());
  });
});
