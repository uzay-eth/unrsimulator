// The Broom Master NPC on the campus Quad and his beside-him workbench stall.
// Hooks cleanly onto engine.npcs (talkables / talkableNear / talkablePlace) and engine.ui.showDialogue
// without modifying engine, NPC, flight, UI, or snow files. Lazily builds 3D assets on first setVisible(true).
import * as THREE from 'three';
import { createAvatar } from '../avatar/index.js';
import { angleDiff } from '../npc/rng.js';
import { findSafePoint, makeWaterTester, walkableY } from '../npc/graph.js';
import { createBroomStall } from './stall.js';

export const MASTER_NAME = 'Broom Master';

const MASTER_ID = 'quad-broom-master';
const MASTER_ROLE = 'craftsman';
const MASTER_TALK_RANGE_M = 3.5;
const NPC_MAX_VIS_SQ = 175 * 175;

const QUAD_CENTER = Object.freeze({ x: 139.88, z: 507.26 });

// Open NE Quad lawn margin: 16.4 m NNE of Quad centre, >29 m clear of both snow forts and their snowmen,
// 8+ m inside the east walkway curb, clear of trees, benches, sitters and hunt spots, facing down the Quad.
export const MASTER_SPOT = Object.freeze({
  x: 145.8,
  z: 492.0,
  heading: -1.78,
});

// Seasoned craftsman palette using the avatar system's existing look options (zero custom character assets).
const MASTER_LOOK = Object.freeze({
  skin: 0xb67b4d,
  hair: 0xc8cdd4,
  hairStyle: 'short',
  top: 0xd99b38,
  bottom: 0x4a5543,
  shoes: 0x7a5c40,
  hat: 'none',
});

// Stall sits on the Master's left side (-X in local frame) and slightly behind (+Z), leaving his waving
// right arm (+X) and direct front approach (-Z) completely open on the Quad lawn.
const STALL_OFFSET_X = -2.25;
const STALL_OFFSET_Z = 0.28;

// Reusable culling scratch (zero per-frame allocations)
const _frustum = new THREE.Frustum();
const _projScreen = new THREE.Matrix4();
const _sphere = new THREE.Sphere(new THREE.Vector3(), 1.6);

function isMasterNpcId(idOrName) {
  if (typeof idOrName !== 'string' || !idOrName) return false;
  const s = idOrName.trim().toLowerCase();
  return s === MASTER_ID || s === MASTER_NAME.toLowerCase();
}

function isMasterNpc(npc) {
  return !!(npc && (isMasterNpcId(npc.id) || isMasterNpcId(npc.name)));
}

/**
 * Create the Broom Master controller for the Quad fallback location.
 * Starts hidden and creates no 3D objects until the first `setVisible(true)`.
 * Returns `{ setVisible(on), update(dt), dispose(), pos }`.
 */
export function createBroomMaster({ engine, api, onTalk } = {}) {
  void api;
  const ctx = engine?.ctx || null;
  const scene = engine?.scene || ctx?.scene || null;
  const npcs = engine?.npcs || null;

  let x = MASTER_SPOT.x;
  let z = MASTER_SPOT.z;
  let y = 0;
  let headTop = 2.15;
  let heading = MASTER_SPOT.heading;

  let built = false;
  let shown = false;
  let disposed = false;
  let avatar = null;
  let stall = null;

  let time = 0;
  let greeted = false;
  let waveT = 0;

  const tagEntry = {
    id: MASTER_ID,
    x,
    y: y + headTop,
    z,
    name: MASTER_NAME,
    role: MASTER_ROLE,
    level: 0,
    landmark: 'The Quad',
    lines: [],
  };

  // Returned by talkableNear: engine HUD builds "<Press E / Tap Talk> to talk to the <role || name>".
  const publicRecord = {
    id: MASTER_ID,
    name: MASTER_NAME,
    role: MASTER_NAME,
    landmark: 'The Quad',
    lines: [],
  };

  // Reused per-frame avatar update payload (zero per-frame allocations)
  const avatarState = {
    speed: 0,
    vy: 0,
    grounded: true,
    mode: 'walk',
    running: false,
    t: 0,
    emote: null,
    emoteT: 0,
  };

  // ---- Hook engine.npcs talk queries (never wraps engine.npcs.update) ----
  const hasOrigTalkables = !!(npcs && Object.prototype.hasOwnProperty.call(npcs, 'talkables'));
  const hasOrigTalkableNear = !!(npcs && Object.prototype.hasOwnProperty.call(npcs, 'talkableNear'));
  const hasOrigTalkablePlace = !!(npcs && Object.prototype.hasOwnProperty.call(npcs, 'talkablePlace'));
  const origTalkables = typeof npcs?.talkables === 'function' ? npcs.talkables : null;
  const origTalkableNear = typeof npcs?.talkableNear === 'function' ? npcs.talkableNear : null;
  const origTalkablePlace = typeof npcs?.talkablePlace === 'function' ? npcs.talkablePlace : null;
  const combinedTags = [];

  const wrappedTalkables = function () {
    const base = origTalkables ? origTalkables.apply(npcs, arguments) : [];
    if (disposed || !shown) return base;
    combinedTags.length = 0;
    for (let i = 0; i < base.length; i++) combinedTags.push(base[i]);
    combinedTags.push(tagEntry);
    return combinedTags;
  };

  const wrappedTalkableNear = function (px, pz, radius = MASTER_TALK_RANGE_M) {
    if (disposed || !shown) {
      return origTalkableNear ? origTalkableNear.apply(npcs, arguments) : null;
    }
    const other = origTalkableNear ? origTalkableNear.call(npcs, px, pz, radius) : null;
    if (!Number.isFinite(px) || !Number.isFinite(pz) || !Number.isFinite(radius) || radius < 0) return other;
    const dMaster = Math.hypot(x - px, z - pz);
    if (dMaster > radius) return other;
    if (!other) return publicRecord;
    const otherPlace = origTalkablePlace?.call(npcs, other.id)
      || (other.name && other.name !== other.id ? origTalkablePlace?.call(npcs, other.name) : null)
      || (Number.isFinite(other.x) && Number.isFinite(other.z) ? other : null);
    if (otherPlace && Math.hypot(otherPlace.x - px, otherPlace.z - pz) < dMaster) return other;
    return publicRecord;
  };

  const wrappedTalkablePlace = function (nameOrId) {
    if (!disposed && shown && isMasterNpcId(nameOrId)) {
      return { x, z, homeX: x, homeZ: z, heading };
    }
    return origTalkablePlace ? origTalkablePlace.apply(npcs, arguments) : null;
  };

  if (npcs) {
    if (origTalkables || !hasOrigTalkables) npcs.talkables = wrappedTalkables;
    if (origTalkableNear || !hasOrigTalkableNear) npcs.talkableNear = wrappedTalkableNear;
    if (origTalkablePlace || !hasOrigTalkablePlace) npcs.talkablePlace = wrappedTalkablePlace;
  }

  // ---- Catch talks with the Broom Master before the generic NPC dialogue opens ----
  let hookedUi = null;
  let origShowDialogue = null;
  let wrappedShowDialogue = null;

  function ensureDialogueHook() {
    if (hookedUi || disposed) return;
    const ui = engine?.ui || null;
    if (!ui || typeof ui.showDialogue !== 'function') return;
    hookedUi = ui;
    origShowDialogue = ui.showDialogue;
    wrappedShowDialogue = function (targetNpc) {
      if (!disposed && shown && isMasterNpc(targetNpc)) {
        onTalk?.();
        return;
      }
      return origShowDialogue.apply(this, arguments);
    };
    ui.showDialogue = wrappedShowDialogue;
  }

  ensureDialogueHook();

  // ---- Lazy spot resolution & 3D asset build (runs only on first setVisible(true)) ----
  function resolveSpot() {
    let rawX = MASTER_SPOT.x;
    let rawZ = MASTER_SPOT.z;
    if (typeof ctx?.findPlace === 'function') {
      try {
        const quad = ctx.findPlace('The Quad');
        if (quad && Number.isFinite(quad.x) && Number.isFinite(quad.z)) {
          rawX = quad.x + (MASTER_SPOT.x - QUAD_CENTER.x);
          rawZ = quad.z + (MASTER_SPOT.z - QUAD_CENTER.z);
        }
      } catch {
        // Keep MASTER_SPOT fallback coordinates
      }
    }

    x = rawX;
    z = rawZ;
    y = 0;

    if (ctx && typeof ctx.heightAt === 'function') {
      try {
        const waterAt = makeWaterTester(ctx);
        const safe = findSafePoint(ctx, waterAt, rawX, rawZ, 12, false);
        if (Array.isArray(safe) && Number.isFinite(safe[0]) && Number.isFinite(safe[1])) {
          x = safe[0];
          z = safe[1];
        }
        const gy = walkableY(ctx, x, z);
        y = Number.isFinite(gy) ? gy : (ctx.heightAt(x, z) || 0);
      } catch {
        const gy = ctx.heightAt?.(x, z);
        y = Number.isFinite(gy) ? gy : 0;
      }
    }

    tagEntry.x = x;
    tagEntry.y = y + headTop;
    tagEntry.z = z;
  }

  function ensureBuilt() {
    if (built) return;
    built = true;
    resolveSpot();

    if (ctx && scene) {
      avatar = createAvatar(ctx, MASTER_LOOK);
      avatar.object.name = `npc:talkable:${MASTER_ID}`;
      avatar.object.userData.npcName = MASTER_NAME;
      avatar.object.userData.npcId = MASTER_ID;
      avatar.object.position.set(x, y, z);
      avatar.object.rotation.y = MASTER_SPOT.heading - Math.PI * 0.5;
      headTop = (avatar.height || 1.75) + 0.4;
      tagEntry.y = y + headTop;

      // Place workbench & rack on the Master's left side in his facing frame
      const sinH = Math.sin(MASTER_SPOT.heading);
      const cosH = Math.cos(MASTER_SPOT.heading);
      const sx = x + STALL_OFFSET_X * sinH - STALL_OFFSET_Z * cosH;
      const sz = z + STALL_OFFSET_X * cosH + STALL_OFFSET_Z * sinH;
      let sy = y;
      if (typeof ctx.heightAt === 'function') {
        try {
          const gy = walkableY(ctx, sx, sz);
          if (Number.isFinite(gy)) sy = gy;
        } catch {
          // Keep Master ground elevation
        }
      }
      stall = createBroomStall({ ctx, engine, x: sx, z: sz, y: sy, heading: MASTER_SPOT.heading });
    }
  }

  function stepVisual(dt, camera, player) {
    const safeDt = Math.min(0.05, Math.max(0.001, dt || 0.016));
    time += safeDt;

    tagEntry.x = x;
    tagEntry.y = y + headTop;
    tagEntry.z = z;

    const cam = camera || engine?.camera || ctx?.camera || null;
    const pl = player || engine?.player || ctx?.getPlayer?.() || null;

    if (stall) stall.update(safeDt, cam);
    if (!avatar) return;

    const cx = cam?.position ? cam.position.x : (pl?.x ?? x);
    const cz = cam?.position ? cam.position.z : (pl?.z ?? z);
    const camD2 = (x - cx) * (x - cx) + (z - cz) * (z - cz);

    let vis = camD2 <= NPC_MAX_VIS_SQ;
    if (vis && cam?.projectionMatrix && cam?.matrixWorldInverse) {
      _projScreen.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      _frustum.setFromProjectionMatrix(_projScreen);
      _sphere.center.set(x, y + 0.9, z);
      vis = _frustum.intersectsSphere(_sphere);
    }
    avatar.object.visible = vis;
    if (!vis) return;

    const px = pl?.x ?? 1e9;
    const pz = pl?.z ?? 1e9;
    const plD2 = (x - px) * (x - px) + (z - pz) * (z - pz);

    let targetHeading = MASTER_SPOT.heading;
    if (plD2 < 64) {
      targetHeading = Math.atan2(-(pz - z), px - x);
      if (plD2 < 30 && !greeted) {
        greeted = true;
        waveT = 2.0;
      }
    } else if (plD2 > 144) {
      greeted = false;
    }

    if (waveT > 0) waveT = Math.max(0, waveT - safeDt);
    heading += angleDiff(targetHeading, heading) * (1 - Math.exp(-safeDt * 6));
    avatar.object.rotation.y = heading - Math.PI * 0.5;

    avatarState.t = time;
    avatarState.emote = waveT > 0 ? 'wave' : null;
    avatarState.emoteT = 2.0 - waveT;
    avatar.update(safeDt, avatarState);
  }

  function setVisible(on) {
    if (disposed) return;
    const want = !!on;
    if (want === shown) return;
    ensureDialogueHook();

    if (want) {
      ensureBuilt();
      shown = true;
      greeted = false;
      waveT = 0;
      if (scene) {
        if (avatar && avatar.object.parent !== scene) scene.add(avatar.object);
        if (stall && stall.group.parent !== scene) scene.add(stall.group);
      }
      if (avatar) avatar.object.visible = true;
      if (stall) stall.group.visible = true;
      stepVisual(0.016, null, null);
    } else {
      shown = false;
      if (avatar) {
        avatar.object.visible = false;
        if (avatar.object.parent) avatar.object.parent.remove(avatar.object);
      }
      if (stall) {
        stall.group.visible = false;
        if (stall.group.parent) stall.group.parent.remove(stall.group);
      }
    }
  }

  function update(dt, camera, player) {
    if (disposed || !shown) return;
    stepVisual(dt, camera, player);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    shown = false;
    combinedTags.length = 0;

    if (npcs) {
      if (npcs.talkables === wrappedTalkables) {
        if (origTalkables) npcs.talkables = origTalkables;
        else if (!hasOrigTalkables) delete npcs.talkables;
      }
      if (npcs.talkableNear === wrappedTalkableNear) {
        if (origTalkableNear) npcs.talkableNear = origTalkableNear;
        else if (!hasOrigTalkableNear) delete npcs.talkableNear;
      }
      if (npcs.talkablePlace === wrappedTalkablePlace) {
        if (origTalkablePlace) npcs.talkablePlace = origTalkablePlace;
        else if (!hasOrigTalkablePlace) delete npcs.talkablePlace;
      }
    }

    if (hookedUi && hookedUi.showDialogue === wrappedShowDialogue) {
      hookedUi.showDialogue = origShowDialogue;
    }
    hookedUi = null;
    origShowDialogue = null;
    wrappedShowDialogue = null;

    if (avatar) {
      if (avatar.object.parent) avatar.object.parent.remove(avatar.object);
      avatar.dispose?.();
      avatar = null;
    }
    if (stall) {
      stall.dispose?.();
      stall = null;
    }
  }

  return {
    get pos() {
      return { x, y, z };
    },
    setVisible,
    update,
    dispose,
  };
}
