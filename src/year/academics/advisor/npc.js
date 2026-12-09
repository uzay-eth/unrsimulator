// Academic Advisor NPC (Miriam) spawned at the William N. Pennington Student Achievement Center (PSAC) east plaza,
// plus the quest-style floating gold marker above her head when the player needs to declare a major at Level 5+.
// Hooks cleanly onto engine.npcs without modifying src/npc/talkables.js or any STORY module.
import * as THREE from 'three';
import { createAvatar } from '../../../avatar/index.js';
import { angleDiff } from '../../../npc/rng.js';
import { findSafePoint, makeWaterTester, walkableY } from '../../../npc/graph.js';
import { npcPlace, onNpcPlace } from '../../../npc/places.js';
import { restBody } from '../../../npc/rest.js';
import {
  ADVISOR_NPC,
  ADVISOR_TALK_RANGE_M,
  isAdvisorNpcId,
  resolveAdvisorPos,
} from '../../../../shared/advisor.js';

const MARKER_SIZE = 128;
const MARKER_LIFT = 0.62; // metres above the nameplate point (matches STORY's markers.js)
const MARKER_SCALE = 0.78;
const MARKER_MAX_D = 160;
const NPC_MAX_VIS_SQ = 175 * 175;
const FAR_POSE_SQ = 25 * 25; // beyond this from the camera her pose is updated every third frame

const _frustum = new THREE.Frustum();
const _projScreen = new THREE.Matrix4();
const _sphere = new THREE.Sphere(new THREE.Vector3(), 1.6);

/** Draw the gold quest-giver ready bubble (matches our quest givers' floating marker style). */
function drawAdvisorMarkerCanvas() {
  const c = document.createElement('canvas');
  c.width = MARKER_SIZE;
  c.height = MARKER_SIZE;
  const g = c.getContext('2d');
  if (!g) return c;
  const x = 14;
  const y = 10;
  const w = 100;
  const hh = 82;
  const r = 22;
  g.beginPath();
  g.moveTo(x + r, y);
  g.lineTo(x + w - r, y);
  g.quadraticCurveTo(x + w, y, x + w, y + r);
  g.lineTo(x + w, y + hh - r);
  g.quadraticCurveTo(x + w, y + hh, x + w - r, y + hh);
  g.lineTo(MARKER_SIZE / 2 + 13, y + hh);
  g.lineTo(MARKER_SIZE / 2, y + hh + 24);
  g.lineTo(MARKER_SIZE / 2 - 13, y + hh);
  g.lineTo(x + r, y + hh);
  g.quadraticCurveTo(x, y + hh, x, y + hh - r);
  g.lineTo(x, y + r);
  g.quadraticCurveTo(x, y, x + r, y);
  g.closePath();
  g.fillStyle = '#f4b63a';
  g.fill();
  g.lineWidth = 7;
  g.strokeStyle = '#ffffff';
  g.stroke();
  g.lineWidth = 2.5;
  g.strokeStyle = '#7a4b00';
  g.stroke();
  const cx = MARKER_SIZE / 2;
  const cy = y + hh / 2;
  g.beginPath();
  g.moveTo(cx - 24, cy + 1);
  g.lineTo(cx - 6, cy + 18);
  g.lineTo(cx + 26, cy - 17);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.lineWidth = 13;
  g.strokeStyle = '#3b2400';
  g.stroke();
  return c;
}

export function mountAdvisorNpc({ engine, isActive = () => true, shouldShowMarker = () => false }) {
  const ctx = engine?.ctx || null;
  const scene = engine?.scene || ctx?.scene || null;
  const rawPos = resolveAdvisorPos(engine?.world || null);
  let x = rawPos[0];
  let z = rawPos[1];
  let y = 0;

  if (ctx && typeof ctx.heightAt === 'function') {
    try {
      const waterAt = makeWaterTester(ctx);
      const safe = findSafePoint(ctx, waterAt, rawPos[0], rawPos[1], 12, false);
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

  let avatar = null;
  let headTop = 2.15;
  if (ctx && scene) {
    avatar = createAvatar(ctx, ADVISOR_NPC.look);
    avatar.object.name = `npc:talkable:${ADVISOR_NPC.id}`;
    avatar.object.userData.npcName = ADVISOR_NPC.name;
    avatar.object.userData.npcId = ADVISOR_NPC.id;
    avatar.object.position.set(x, y, z);
    avatar.object.rotation.y = ADVISOR_NPC.heading - Math.PI * 0.5;
    scene.add(avatar.object);
    headTop = (avatar.height || 1.75) + 0.4;
  }

  let markerSprite = null;
  let markerMat = null;
  if (scene && typeof document !== 'undefined') {
    const tex = new THREE.CanvasTexture(drawAdvisorMarkerCanvas());
    tex.colorSpace = THREE.SRGBColorSpace;
    markerMat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, fog: false });
    markerSprite = new THREE.Sprite(markerMat);
    markerSprite.name = `academics:advisor-marker:${ADVISOR_NPC.name}`;
    markerSprite.scale.set(MARKER_SCALE, MARKER_SCALE, 1);
    markerSprite.renderOrder = 5;
    markerSprite.visible = false;
    markerSprite.position.set(x, y + headTop + MARKER_LIFT, z);
    scene.add(markerSprite);
  }

  const tagEntry = {
    id: ADVISOR_NPC.id,
    x,
    y: y + headTop,
    z,
    name: ADVISOR_NPC.name,
    role: ADVISOR_NPC.role,
    level: ADVISOR_NPC.level,
    landmark: ADVISOR_NPC.landmark,
    lines: ADVISOR_NPC.lines,
  };

  const publicRecord = {
    id: ADVISOR_NPC.id,
    name: ADVISOR_NPC.name,
    role: ADVISOR_NPC.role,
    landmark: ADVISOR_NPC.landmark,
    lines: ADVISOR_NPC.lines,
  };

  let time = 0;
  let baseHeading = ADVISOR_NPC.heading;
  let heading = ADVISOR_NPC.heading;
  let greeted = false;
  let waveT = 0;
  let poseDt = 0, poseSkip = 0;
  let visible = false;
  let markerShown = false;
  let disposed = false;

  function stepNpc(dt, camera, player) {
    if (disposed) return;
    const active = !!isActive();
    if (!active) {
      visible = false;
      markerShown = false;
      if (avatar) avatar.object.visible = false;
      if (markerSprite) markerSprite.visible = false;
      return;
    }
    const safeDt = Math.min(0.05, Math.max(0.001, dt || 0.016));
    time += safeDt;

    tagEntry.x = x;
    tagEntry.y = y + headTop;
    tagEntry.z = z;

    const cam = camera || engine?.camera || null;
    const pl = player || engine?.player || ctx?.getPlayer?.() || null;
    const cx = cam?.position ? cam.position.x : (pl?.x ?? 0);
    const cz = cam?.position ? cam.position.z : (pl?.z ?? 0);
    const camD2 = (x - cx) * (x - cx) + (z - cz) * (z - cz);

    if (markerSprite) {
      const want = !!shouldShowMarker();
      markerShown = want && Math.sqrt(camD2) <= MARKER_MAX_D;
      markerSprite.visible = markerShown;
      if (markerShown) {
        markerSprite.position.set(x, tagEntry.y + MARKER_LIFT + Math.sin(time * 2.2) * 0.07, z);
      }
    }

    if (!avatar) return;

    let vis = camD2 <= NPC_MAX_VIS_SQ;
    if (vis && cam?.projectionMatrix && cam?.matrixWorldInverse) {
      _projScreen.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      _frustum.setFromProjectionMatrix(_projScreen);
      _sphere.center.set(x, y + 0.9, z);
      vis = _frustum.intersectsSphere(_sphere);
    }
    visible = vis;
    avatar.object.visible = vis;
    restBody(avatar.object, !vis); // hidden: her bones are not walked every frame (src/npc/rest.js)
    if (!vis) return;

    const px = pl?.x ?? 1e9;
    const pz = pl?.z ?? 1e9;
    const plD2 = (x - px) * (x - px) + (z - pz) * (z - pz);

    let targetHeading = baseHeading;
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
    // far from the camera her idle sway is a pixel or two: the pose is brought up to date every third frame there
    poseDt += safeDt;
    if (camD2 > FAR_POSE_SQ && waveT <= 0 && plD2 >= 64 && ++poseSkip < 3) return;
    const stepDt = Math.min(0.05, poseDt);
    poseDt = 0; poseSkip = 0;
    avatar.update(stepDt, {
      speed: 0,
      vy: 0,
      grounded: true,
      mode: 'walk',
      running: false,
      t: time,
      emote: waveT > 0 ? 'wave' : null,
      emoteT: 2.0 - waveT,
    });
  }

  // A place given by another module (the Quad market gives her a stall: src/npc/places.js). The spot is exact, so
  // there is no search for a safe point. It may be given before this module mounts or after.
  function standAt(place) {
    if (!place || !Number.isFinite(place.x) || !Number.isFinite(place.z)) return;
    x = place.x;
    z = place.z;
    const gy = ctx ? walkableY(ctx, x, z) : NaN;
    y = Number.isFinite(gy) ? gy : (Number.isFinite(ctx?.heightAt?.(x, z)) ? ctx.heightAt(x, z) : y);
    if (Number.isFinite(place.heading)) { baseHeading = place.heading; heading = place.heading; }
    if (avatar) {
      avatar.object.position.set(x, y, z);
      avatar.object.rotation.y = heading - Math.PI * 0.5;
      avatar.setBackpack?.(false);
    }
    tagEntry.x = x;
    tagEntry.y = y + headTop;
    tagEntry.z = z;
    if (place.tag) Object.assign(tagEntry, place.tag);
    if (markerSprite) markerSprite.position.set(x, tagEntry.y + MARKER_LIFT, z);
    greeted = false;
  }
  standAt(npcPlace(ADVISOR_NPC.id));
  const offPlace = onNpcPlace((id, place) => { if (id === ADVISOR_NPC.id && !disposed) standAt(place); });

  // Hook into engine.npcs without modifying src/npc/talkables.js or src/mmo/**
  const npcs = engine?.npcs || null;
  const origTalkables = typeof npcs?.talkables === 'function' ? npcs.talkables : null;
  const origTalkableNear = typeof npcs?.talkableNear === 'function' ? npcs.talkableNear : null;
  const origTalkablePlace = typeof npcs?.talkablePlace === 'function' ? npcs.talkablePlace : null;
  const origUpdate = typeof npcs?.update === 'function' ? npcs.update : null;
  const combinedTags = [];

  if (npcs) {
    npcs.talkables = () => {
      const base = origTalkables ? origTalkables.call(npcs) : [];
      if (disposed || !isActive()) return base;
      combinedTags.length = 0;
      for (let i = 0; i < base.length; i++) combinedTags.push(base[i]);
      combinedTags.push(tagEntry);
      return combinedTags;
    };
    npcs.talkableNear = (px, pz, radius = ADVISOR_TALK_RANGE_M) => {
      const other = origTalkableNear ? origTalkableNear.call(npcs, px, pz, radius) : null;
      if (disposed || !isActive() || !Number.isFinite(px) || !Number.isFinite(pz)) return other;
      const dAdv = Math.hypot(x - px, z - pz);
      if (dAdv > radius) return other;
      if (!other) return publicRecord;
      const otherPlace = origTalkablePlace?.call(npcs, other.id || other.name);
      if (otherPlace && Math.hypot(otherPlace.x - px, otherPlace.z - pz) < dAdv) return other;
      return publicRecord;
    };
    npcs.talkablePlace = (nameOrId) => {
      if (!disposed && isActive() && isAdvisorNpcId(nameOrId)) {
        return { x, z, homeX: x, homeZ: z, heading };
      }
      return origTalkablePlace ? origTalkablePlace.call(npcs, nameOrId) : null;
    };
    if (origUpdate) {
      npcs.update = (dt, camera, player) => {
        origUpdate.call(npcs, dt, camera, player);
        stepNpc(dt, camera, player);
      };
    }
  }

  return {
    get pos() { return { x, y, z }; },
    get tagEntry() { return tagEntry; },
    get publicRecord() { return publicRecord; },
    get visible() { return visible; },
    get markerVisible() { return markerShown; },
    get markerSprite() { return markerSprite; },
    update(dt, camera, player) {
      if (!origUpdate) stepNpc(dt, camera, player);
      else if (markerSprite && !disposed) {
        const want = !!isActive() && !!shouldShowMarker();
        const cam = camera || engine?.camera || null;
        const dist = cam?.position ? Math.hypot(x - cam.position.x, z - cam.position.z) : 0;
        markerShown = want && dist <= MARKER_MAX_D;
        markerSprite.visible = markerShown;
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      offPlace();
      if (npcs) {
        if (origTalkables) npcs.talkables = origTalkables;
        if (origTalkableNear) npcs.talkableNear = origTalkableNear;
        if (origTalkablePlace) npcs.talkablePlace = origTalkablePlace;
        if (origUpdate) npcs.update = origUpdate;
      }
      if (avatar && scene) {
        scene.remove(avatar.object);
        avatar.dispose?.();
      }
      avatar = null;
      if (markerSprite && scene) scene.remove(markerSprite);
      if (markerMat) {
        markerMat.map?.dispose?.();
        markerMat.dispose?.();
      }
      markerSprite = null;
      markerMat = null;
    },
  };
}
