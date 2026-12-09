// The daily fortune charm: a soft sparkle at the player's heels until Reno midnight, on this screen only.
// One draw call of at most 24 points, built only while active. Storage holds only the Reno date (YYYY-MM-DD) under
// "unr.fortune.day". The decision helpers (charmActive, rememberCharm) need no three.js rendering.
import * as THREE from 'three';
import { renoDay } from './fortune.js';

export const CHARM_STORAGE_KEY = 'unr.fortune.day';
export const CHARM_POINT_COUNT = 24;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_CHECK_S = 1;
const DAY_CHECK_MS = 1000;

function safeLocalStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function readNow(now) {
  return typeof now === 'function' ? now() : now;
}

/** True when storage holds today's Reno date (YYYY-MM-DD) under unr.fortune.day. Never throws. */
export function charmActive(storage, now = Date.now) {
  try {
    const raw = storage?.getItem?.(CHARM_STORAGE_KEY);
    if (typeof raw !== 'string' || !DAY_RE.test(raw)) return false;
    return raw === renoDay(readNow(now));
  } catch {
    return false;
  }
}

/** Store today's Reno date (YYYY-MM-DD) under unr.fortune.day. Returns true when saved, false otherwise. Never throws. */
export function rememberCharm(storage, now = Date.now) {
  const day = renoDay(readNow(now));
  try {
    if (!storage || typeof storage.setItem !== 'function') return false;
    storage.setItem(CHARM_STORAGE_KEY, day);
    return true;
  } catch {
    return false;
  }
}

/**
 * Create the local sparkle charm controller.
 *   scene: THREE.Scene (optional in headless tests)
 *   storage: Storage-like object (defaults to safe localStorage)
 *   now: () => ms (defaults to Date.now)
 * -> { active, grant(), update(dt, playerPos), dispose() }
 */
export function createCharm({ scene = null, storage = undefined, now = Date.now } = {}) {
  const store = storage === undefined ? safeLocalStorage() : storage;
  const nowFn = typeof now === 'function' ? now : () => readNow(now);

  let disposed = false;
  let activeDay = null;
  let points = null;
  let positions = null;
  let seeds = null;
  let seededPos = false;
  let lastX = 0;
  let lastY = 0;
  let lastZ = 0;
  let elapsed = 0;
  let checkAcc = 0;
  let lastCheckMs = nowFn();

  function buildPoints() {
    if (points || !scene || typeof scene.add !== 'function') return;
    positions = new Float32Array(CHARM_POINT_COUNT * 3);
    const colors = new Float32Array(CHARM_POINT_COUNT * 3);
    seeds = new Float32Array(CHARM_POINT_COUNT * 4); // angle, phase, radius, lift speed
    const palette = [
      [1.0, 0.94, 0.72], // warm starlight
      [0.86, 0.94, 1.0], // frost white
      [0.82, 0.72, 1.0], // soft lilac
    ];
    for (let i = 0; i < CHARM_POINT_COUNT; i++) {
      const t = i / CHARM_POINT_COUNT;
      seeds[i * 4] = t * Math.PI * 2 * 3.0;
      seeds[i * 4 + 1] = t;
      seeds[i * 4 + 2] = 0.16 + ((i * 7) % 11) * 0.03;
      seeds[i * 4 + 3] = 0.32 + ((i * 5) % 7) * 0.04;
      const c = palette[i % palette.length];
      colors[i * 3] = c[0];
      colors[i * 3 + 1] = c[1];
      colors[i * 3 + 2] = c[2];
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const mat = new THREE.PointsMaterial({
      size: 0.14,
      vertexColors: true,
      transparent: true,
      opacity: 0.86,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    });
    points = new THREE.Points(geo, mat);
    points.name = 'quadhub:charm';
    points.renderOrder = 5;
    points.frustumCulled = false;
    seededPos = false;
    scene.add(points);
  }

  function destroyPoints() {
    if (!points) return;
    scene?.remove?.(points);
    points.geometry?.dispose?.();
    points.material?.dispose?.();
    points = null;
    positions = null;
    seeds = null;
    seededPos = false;
  }

  function deactivate() {
    activeDay = null;
    destroyPoints();
  }

  function refreshDay(force = false) {
    if (disposed || !activeDay) return false;
    const t = nowFn();
    if (!force && checkAcc < DAY_CHECK_S && Math.abs(t - lastCheckMs) < DAY_CHECK_MS) return true;
    checkAcc = 0;
    lastCheckMs = t;
    if (renoDay(t) !== activeDay) {
      deactivate();
      return false;
    }
    return true;
  }

  if (charmActive(store, nowFn)) {
    activeDay = renoDay(nowFn());
    lastCheckMs = nowFn();
    buildPoints();
  }

  function seedAround(px, py, pz) {
    for (let i = 0; i < CHARM_POINT_COUNT; i++) {
      const ang = seeds[i * 4];
      const life = seeds[i * 4 + 1];
      const rad = seeds[i * 4 + 2];
      const lift = seeds[i * 4 + 3];
      positions[i * 3] = px + Math.cos(ang) * rad;
      positions[i * 3 + 1] = py + 0.08 + life * lift;
      positions[i * 3 + 2] = pz + Math.sin(ang) * rad;
    }
    lastX = px;
    lastY = py;
    lastZ = pz;
    seededPos = true;
    points.geometry.attributes.position.needsUpdate = true;
  }

  return {
    get active() {
      return refreshDay(true);
    },

    grant() {
      if (disposed) return false;
      const t = nowFn();
      activeDay = renoDay(t);
      lastCheckMs = t;
      checkAcc = 0;
      rememberCharm(store, () => t);
      buildPoints();
      return true;
    },

    update(dt, playerPos) {
      if (disposed || !activeDay) return;
      const safeDt = Math.min(0.1, Math.max(0, Number(dt) || 0));
      checkAcc += safeDt;
      if (!refreshDay(false)) return;
      if (!points || !playerPos || !Number.isFinite(playerPos.x) || !Number.isFinite(playerPos.z)) return;

      const px = playerPos.x;
      const py = Number.isFinite(playerPos.y) ? playerPos.y : 0;
      const pz = playerPos.z;
      if (!seededPos || Math.hypot(px - lastX, pz - lastZ) > 10) {
        seedAround(px, py, pz);
        return;
      }

      elapsed += safeDt;
      const rate = 0.85;
      for (let i = 0; i < CHARM_POINT_COUNT; i++) {
        const base = i * 4;
        const prevLife = seeds[base + 1];
        let life = prevLife + safeDt * rate;
        if (life >= 1) {
          life -= Math.floor(life);
          const ang = seeds[base] + elapsed * 1.3;
          const rad = seeds[base + 2];
          positions[i * 3] = px + Math.cos(ang) * rad;
          positions[i * 3 + 1] = py + 0.08 + life * seeds[base + 3];
          positions[i * 3 + 2] = pz + Math.sin(ang) * rad;
        } else {
          const ang = seeds[base] + elapsed * 0.9;
          positions[i * 3] += Math.cos(ang) * safeDt * 0.06;
          positions[i * 3 + 1] += seeds[base + 3] * safeDt * rate;
          positions[i * 3 + 2] += Math.sin(ang) * safeDt * 0.06;
        }
        seeds[base + 1] = life;
      }
      lastX = px;
      lastY = py;
      lastZ = pz;
      points.geometry.attributes.position.needsUpdate = true;
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      deactivate();
    },
  };
}
