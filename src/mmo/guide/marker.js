// In-world quest destination marker (3D golden beacon + floating distance readout that counts down).
// Visible from ground and from a broom in the air, by day and at night.
// At most 4 draw calls, no external textures, no shadow casting; safe-rect checked so the readout never covers HUD controls.
import {
  CanvasTexture, CylinderGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial, OctahedronGeometry, RingGeometry, Vector3,
} from 'three';
import { h } from '../../ui/util.js';

// Controls the projected world distance readout must never overlap (desktop and 390x844 phone).
const AVOID_SELECTORS = [
  '.calm-menu-btn', '.calm-clock', '.minimap', '.mmo-bottom', '.mmo-scrolls', '.mmo-tracker',
  '.mmo-pin-card', '.mmo-qnote', '.mmo-qdone', '.joy-base', '.touch-btns', '.snow-throw-wrap', '.chat', '.yr-hud-anchor', '.hud-tools',
];

function beamTexture() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 4; c.height = 128;
  const g = c.getContext('2d');
  const gr = g.createLinearGradient(0, 0, 0, 128);
  gr.addColorStop(0.0, 'rgba(255,232,140,0)');
  gr.addColorStop(0.18, 'rgba(255,220,112,0.55)');
  gr.addColorStop(0.65, 'rgba(245,190,62,0.78)');
  gr.addColorStop(0.92, 'rgba(255,235,165,0.95)');
  gr.addColorStop(1.0, 'rgba(255,235,165,0.15)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 4, 128);
  return new CanvasTexture(c);
}

function pinBeamTexture() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 4; c.height = 128;
  const g = c.getContext('2d');
  const gr = g.createLinearGradient(0, 0, 0, 128);
  gr.addColorStop(0.0, 'rgba(255,255,255,0)');
  gr.addColorStop(0.18, 'rgba(255,255,255,0.58)');
  gr.addColorStop(0.65, 'rgba(255,255,255,0.82)');
  gr.addColorStop(0.92, 'rgba(255,255,255,0.96)');
  gr.addColorStop(1.0, 'rgba(255,255,255,0.16)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 4, 128);
  return new CanvasTexture(c);
}

/** Check if rect [x0, y0, x1, y1] overlaps any rect in avoidList. Exported for tests. */
export function overlapsAny(rect, avoidList) {
  for (const r of avoidList) {
    if (rect[0] < r[2] && rect[2] > r[0] && rect[1] < r[3] && rect[3] > r[1]) return true;
  }
  return false;
}

export function createWorldMarker(engine, layer, { unifiedYear = false } = {}) {
  const group = new Group();
  group.name = 'mmo:quest-marker';
  group.visible = false;

  const tex = beamTexture();
  let pinTex = null;
  let lastIsPin = false;
  const outerMat = new MeshBasicMaterial({
    color: 0xf5c654, map: tex, transparent: true, opacity: 0.62,
    depthWrite: false, fog: false, toneMapped: false, side: DoubleSide,
  });
  const coreMat = new MeshBasicMaterial({
    color: 0xfff5cc, map: tex, transparent: true, opacity: 0.72,
    depthWrite: false, fog: false, toneMapped: false, side: DoubleSide,
  });
  const ringMat = new MeshBasicMaterial({
    color: 0xf5c654, transparent: true, opacity: 0.85,
    depthWrite: false, fog: false, toneMapped: false, side: DoubleSide,
  });
  const gemMat = new MeshBasicMaterial({
    color: 0xffd25a, transparent: true, opacity: 0.96,
    depthWrite: false, fog: false, toneMapped: false,
  });

  // Tapered skyward beam (wider at top so it reads clearly from a broom in the air as well as from the ground)
  const outerBeam = new Mesh(new CylinderGeometry(1.7, 0.85, 1, 14, 1, true), outerMat);
  const coreBeam = new Mesh(new CylinderGeometry(0.45, 0.28, 1, 10, 1, true), coreMat);
  const ring = new Mesh(new RingGeometry(2.2, 3.0, 36), ringMat);
  ring.rotation.x = -Math.PI / 2;
  const gem = new Mesh(new OctahedronGeometry(1.15), gemMat);

  for (const m of [outerBeam, coreBeam, ring, gem]) {
    m.frustumCulled = false;
    m.renderOrder = 6;
    m.castShadow = false;
    m.receiveShadow = false;
  }
  group.add(outerBeam, coreBeam, ring, gem);
  engine.scene?.add(group);

  // Projected in-world distance readout (small badge that counts down live as you approach)
  let pin = null, pinDist = null;
  if (layer && typeof document !== 'undefined') {
    pin = h('div', 'mmo-world-pin');
    pin.hidden = true;
    pin.setAttribute('aria-hidden', 'true');
    const ic = h('i', 'mmo-world-pin-ic', '◆');
    pinDist = h('span', 'mmo-world-pin-d');
    pin.append(ic, pinDist);
    layer.append(pin);
  }

  const v = new Vector3();
  const camPos = new Vector3();
  let curKey = '';
  let anchorY = 0;
  let gemBaseY = 0;
  let t = 0;
  let avoidRects = [];
  let avoidAge = 0;
  let lastDistText = '';
  let lastTarget = null;
  let lastDist = 0;

  function place(target) {
    const gy = typeof engine.ctx?.heightAt === 'function' ? engine.ctx.heightAt(target.x, target.z) : 0;
    // The target stands on walkable ground at the door. The beam rises from that ground, never from the roof.
    const height = 76;
    outerBeam.scale.set(1, height, 1);
    outerBeam.position.set(target.x, gy + height / 2, target.z);
    coreBeam.scale.set(1, height, 1);
    coreBeam.position.set(target.x, gy + height / 2, target.z);

    ring.position.set(target.x, gy + 0.28, target.z);
    gemBaseY = gy + 6.5;
    gem.position.set(target.x, gemBaseY, target.z);
    anchorY = gy + 8.5;
  }

  function refreshAvoidRects() {
    avoidRects = [];
    if (typeof document === 'undefined') return;
    const hud = document.querySelector('.ui-hud');
    if (!hud) return;
    for (const sel of AVOID_SELECTORS) {
      for (const el of hud.querySelectorAll(sel)) {
        if (el.hidden) continue;
        const st = getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') continue;
        const r = el.getBoundingClientRect();
        if (r.width > 1 && r.height > 1) {
          avoidRects.push([r.left - 6, r.top - 6, r.right + 6, r.bottom + 6]);
        }
      }
    }
  }

  function hide() {
    group.visible = false;
    lastTarget = null;
    if (pin) pin.hidden = true;
  }

  function projectPin(cam) {
    if (!pin || !cam || !lastTarget || typeof innerWidth !== 'number' || innerWidth <= 0) return;
    const hudEl = layer?.closest?.('.ui-hud');
    const blocked = !!hudEl && (hudEl.classList.contains('has-modal') || hudEl.classList.contains('mmo-has-win') || hudEl.classList.contains('calm-menu-open') || hudEl.classList.contains('yr-has-modal'));
    if (blocked) { pin.hidden = true; return; }

    cam.updateMatrixWorld?.();
    cam.matrixWorldInverse?.copy(cam.matrixWorld).invert();
    v.set(lastTarget.x, anchorY, lastTarget.z).applyMatrix4(cam.matrixWorldInverse);
    if (v.z >= -0.2) { pin.hidden = true; return; } // behind camera
    v.applyMatrix4(cam.projectionMatrix);
    const sx = (v.x * 0.5 + 0.5) * innerWidth;
    const sy = (-v.y * 0.5 + 0.5) * innerHeight;
    const padX = 44, padY = 48;
    if (sx < padX || sx > innerWidth - padX || sy < padY || sy > innerHeight - padY) {
      pin.hidden = true;
      return;
    }

    const isPin = !!lastTarget.isPin;
    pin.classList.toggle('is-pin', isPin);
    const distNum = `${Math.max(0, Math.round(lastDist))} m`;
    const dText = (isPin && innerWidth >= 700 && lastTarget.label)
      ? `${lastTarget.label} · ${distNum}`
      : distNum;
    const halfW = Math.min(140, Math.max(38, dText.length * 4 + 16));
    const halfH = 14;
    const box = [sx - halfW, sy - halfH, sx + halfW, sy + halfH];
    if (overlapsAny(box, avoidRects)) {
      pin.hidden = true;
      return;
    }

    if (dText !== lastDistText) {
      lastDistText = dText;
      pinDist.textContent = dText;
    }
    pin.style.transform = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px) translate(-50%, -50%)`;
    pin.hidden = false;
  }

  // Re-project with the exact camera matrix that renders the beacon (stays dead-center even when broom flightCam modifies camera after ui.update)
  outerBeam.onBeforeRender = (_renderer, _scene, cam) => {
    if (cam === engine.camera && group.visible && lastTarget) projectPin(cam);
  };

  function update(dt, target) {
    t += Number.isFinite(dt) ? Math.min(0.1, Math.max(0, dt)) : 0;
    const player = engine.player;
    // Under VITE_GUIDE=1 (unifiedYear), render the single golden 3D marker for unified First Year targets (August)
    // while src/year/chapter/marker.js suppresses its turquoise marker so there is strictly one target in-world.
    const deferToYear = target?.fromYear && (!unifiedYear || target.unifiedMarker === false);
    if (!target || target.kind !== 'point' || deferToYear || !player || engine.playing === false) {
      hide();
      return;
    }

    const key = `${target.id}|${target.x.toFixed(1)}|${target.z.toFixed(1)}|${target.top ?? ''}`;
    if (key !== curKey) {
      curKey = key;
      place(target);
    }

    const dist = Math.hypot(target.x - player.x, target.z - player.z);
    lastTarget = target;
    lastDist = dist;
    const night = typeof engine.ctx?.nightFactor === 'function' ? (engine.ctx.nightFactor() || 0) : 0;

    // Day & night contrast adaptation: original warm gold gradient for quests, pure white tinted sky-cyan for custom map pins
    const isPin = !!target.isPin;
    if (isPin !== lastIsPin) {
      lastIsPin = isPin;
      if (isPin && !pinTex) pinTex = pinBeamTexture();
      const map = isPin ? pinTex : tex;
      outerMat.map = map;
      coreMat.map = map;
      outerMat.needsUpdate = true;
      coreMat.needsUpdate = true;
    }
    if (isPin) {
      outerMat.color.setHex(night > 0.45 ? 0x6ce0ff : 0x24b8ff);
      coreMat.color.setHex(night > 0.45 ? 0xe0f8ff : 0xc8f2ff);
      gemMat.color.setHex(night > 0.45 ? 0x7ee6ff : 0x38c6ff);
      ringMat.color.setHex(night > 0.45 ? 0x6ce0ff : 0x2ec0ff);
    } else {
      outerMat.color.setHex(night > 0.45 ? 0xffe07a : 0xebb226);
      coreMat.color.setHex(night > 0.45 ? 0xfffbe0 : 0xfff4c2);
      gemMat.color.setHex(night > 0.45 ? 0xffe68a : 0xf4bd34);
      ringMat.color.setHex(night > 0.45 ? 0xffe07a : 0xf2b92e);
    }

    const nearFade = Math.max(0.28, Math.min(1, (dist - 4) / 16));
    outerMat.opacity = (0.52 + night * 0.22) * nearFade;
    coreMat.opacity = (0.62 + night * 0.25) * nearFade;
    ringMat.opacity = 0.78 + night * 0.16;

    // Gentle bob & spin; scale gem modestly with distance so it stays clear from far away and from a broom
    const cam = engine.camera;
    let camDist = dist;
    if (cam) {
      cam.updateMatrixWorld?.();
      camPos.setFromMatrixPosition(cam.matrixWorld);
      camDist = camPos.distanceTo(gem.position);
    }
    const gemScale = Math.max(1.0, Math.min(3.8, camDist * 0.016));
    gem.scale.setScalar(gemScale);
    gem.position.y = gemBaseY + Math.sin(t * 2.4) * 0.45;
    gem.rotation.y = t * 1.4;
    const pulse = 1 + Math.sin(t * 2.8) * 0.1;
    ring.scale.set(pulse, pulse, 1);

    group.visible = true;

    avoidAge -= dt;
    if (avoidAge <= 0) { avoidAge = 0.25; refreshAvoidRects(); }
    projectPin(cam);
  }

  function stats() {
    return {
      visible: group.visible,
      pinVisible: !!(pin && !pin.hidden),
      drawCalls: group.visible ? 4 : 0,
    };
  }

  function dispose() {
    engine.scene?.remove(group);
    for (const m of [outerBeam, coreBeam, ring, gem]) {
      m.geometry.dispose();
      m.material.dispose();
    }
    tex?.dispose();
    pinTex?.dispose();
    pin?.remove();
  }

  return { update, hide, stats, dispose };
}
