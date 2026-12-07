// Wave 3C PR C: Discoverable Christmas easter eggs across the real UNR campus.
// Lazy-loaded ONLY when VITE_XMAS=1; off by default (0 bytes in dist when VITE_XMAS is unset/0).
// Zero external network requests, zero real people, zero trademarks, zero realtime PointLights.
import './xmas.css';
import { xmasOn } from './switch.js';
import { resolveXmasPlacements } from './placements.js';
import { createXmasSceneMeshes } from './geometry.js';
import { createAvatarScarfController } from './scarf.js';

export const GIFT_STORAGE_KEY = 'unr.xmas.gift.v1';
export const REINDEER_STORAGE_KEY = 'unr.xmas.reindeer.v1';

export const CLARA_XMAS_LINE =
  "If you're exploring this winter, follow the warm string lights on the Quad — and if you borrow a broom, peek over Morrill Hall's roof for a quiet winter visitor.";

function readFlag(storage, key) {
  try {
    const raw = storage?.getItem?.(key);
    return raw === '1' || raw === 'true' || (typeof raw === 'string' && raw.startsWith('{'));
  } catch {
    return false;
  }
}

function writeFlag(storage, key, val = '1') {
  try {
    storage?.setItem?.(key, val);
  } catch { /* private mode */ }
}

function getStorage(envStorage) {
  if (envStorage !== undefined) return envStorage;
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Idempotently append Clara's short secret holiday line via runtime talkables API
 * (never edits src/npc/talkables.js).
 */
export function attachClaraHolidayLine(npcs) {
  if (!npcs || typeof npcs.talkablePlace !== 'function' || typeof npcs.talkableNear !== 'function') {
    return false;
  }
  const pos = npcs.talkablePlace('Clara');
  if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.z)) return false;
  const clara = npcs.talkableNear(pos.x, pos.z, 1.5);
  if (!clara || clara.name !== 'Clara' || !Array.isArray(clara.lines)) return false;
  if (!clara.lines.includes(CLARA_XMAS_LINE)) {
    clara.lines.push(CLARA_XMAS_LINE);
  }
  return true;
}

/**
 * Claim the Hidden Holiday Gift Box once per player:
 * - Persists in localStorage (`unr.xmas.gift.v1`)
 * - Unlocks and equips the wearable Festive Winter Scarf cosmetic (client-side, zero phantom XP under YEAR_ENABLED=1).
 */
export function claimHolidayGift({ storage = getStorage(), onClaim = null } = {}) {
  const alreadyStored = readFlag(storage, GIFT_STORAGE_KEY);
  if (alreadyStored) {
    return { claimed: false, alreadyClaimed: true, cosmetic: 'festive-scarf' };
  }
  writeFlag(storage, GIFT_STORAGE_KEY, '1');
  if (typeof onClaim === 'function') onClaim({ cosmetic: 'festive-scarf' });
  return { claimed: true, alreadyClaimed: false, cosmetic: 'festive-scarf' };
}

function isTypingTarget(el) {
  return Boolean(
    el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable),
  );
}

function isHudBlocked() {
  if (typeof document === 'undefined' || !document.querySelector) return false;
  return Boolean(
    document.querySelector(
      '.ui-hud.has-modal, .ui-hud.has-dlg, .ui-hud.chat-typing, .ui-hud.mmo-has-win, .ui-hud.yr-has-modal',
    ),
  );
}

/**
 * Install Wave 3C Christmas easter eggs on an initialized Engine instance.
 * Returns null immediately when disabled by ?xmas=0 or outside Reno Dec 1 – Jan 6.
 */
export function installXmas(engine, api, ui, uiRoot, params, opts = {}) {
  const buildOn = opts.buildOn !== undefined ? opts.buildOn : true;
  const now = opts.now || new Date();
  if (!xmasOn({ buildOn, params, now })) return null;
  if (!engine || !engine.scene || !engine.world) return null;

  const storage = getStorage(opts.storage);
  const placements = resolveXmasPlacements(engine.world, {
    heightAt: engine.ctx?.heightAt,
    landmarkObjects: engine.landmarkObjects,
    skin: engine.skin,
  });

  // 1. Add merged seasonal campus meshes (4 draw calls: matte, satin, lights, gift lid)
  const visuals = createXmasSceneMeshes(placements, { quality: engine.quality || 'high' });
  engine.scene.add(visuals.root);

  // Add trunk / snowman collision cylinders if engine.collision is present
  if (engine.collision && typeof engine.collision.add === 'function') {
    engine.collision.add(placements.tree.collider);
    engine.collision.add(placements.snowman.collider);
  }

  // 2. Wearable Festive Winter Scarf controller (1 draw call when equipped)
  const scarf = createAvatarScarfController(engine);
  scarf.setShadow((engine.quality || 'high') !== 'low');

  let giftClaimed = readFlag(storage, GIFT_STORAGE_KEY);
  let scarfEquipped = giftClaimed;
  let reindeerSpotted = readFlag(storage, REINDEER_STORAGE_KEY);
  let giftOpenT = giftClaimed ? 1 : 0;
  let nearGift = false;
  let timeSec = 0;
  let disposed = false;

  if (scarfEquipped) {
    scarf.setEquipped(true);
    // Sync again once realistic body finishes async load
    engine.avatar?.object?.userData?.realPeople?.ready?.then?.(() => {
      if (!disposed && scarfEquipped) scarf.sync();
    });
  }

  // 3. Append short secret holiday line to story NPC Clara (idempotent, runtime-only)
  const npcLineAdded = attachClaraHolidayLine(engine.npcs);

  // 4. Clean, unobtrusive Gift Box interaction prompt (desktop E / click, phone tap)
  let promptBtn = null;
  if (typeof document !== 'undefined' && uiRoot) {
    promptBtn = document.createElement('button');
    promptBtn.type = 'button';
    promptBtn.className = 'xmas-prompt';
    promptBtn.hidden = true;
    promptBtn.setAttribute('aria-label', 'Open Holiday Gift');

    const kbd = document.createElement('kbd');
    kbd.className = 'xmas-prompt-kbd';
    kbd.textContent = 'E';
    const label = document.createElement('span');
    label.textContent = 'Open Holiday Gift';
    promptBtn.append(kbd, label);

    promptBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    promptBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openGift();
      promptBtn.blur();
    });
    uiRoot.appendChild(promptBtn);
  }

  function openGift() {
    if (disposed) return false;
    const res = claimHolidayGift({
      storage,
      onClaim: () => {
        ui?.showToast?.('Holiday Gift opened! Festive Winter Scarf unlocked');
      },
    });
    giftClaimed = true;
    scarfEquipped = true;
    scarf.setEquipped(true);
    if (promptBtn) promptBtn.hidden = true;
    nearGift = false;
    return res.claimed;
  }

  function spotReindeer() {
    if (disposed || reindeerSpotted) return false;
    reindeerSpotted = true;
    writeFlag(storage, REINDEER_STORAGE_KEY, '1');
    ui?.showToast?.('You spotted the rooftop visitor!');
    return true;
  }

  // Quality listener: disable ALL castShadow on quality === 'low' (phone = 0 shadow cost)
  const onQuality = (e) => {
    const q = e?.detail?.quality || engine.quality || 'high';
    visuals.applyQuality(q);
    scarf.setShadow(q !== 'low');
  };
  engine.events?.addEventListener?.('quality', onQuality);

  // Keyboard shortcut: press E near unclaimed gift box (never steals E from typing, modals, or NPC dialogue)
  const onKeyDown = (e) => {
    if (disposed || e.code !== 'KeyE' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!nearGift || giftClaimed || !engine.playing || engine.follow?.fixed) return;
    if (isTypingTarget(document.activeElement) || isHudBlocked()) return;
    const p = engine.player;
    if (p && p.mode === 'broom') return;
    e.preventDefault();
    e.stopPropagation();
    openGift();
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', onKeyDown, true);
  }

  // Per-frame update hooked cleanly onto engine.step
  function update(dt) {
    if (disposed) return;
    const safeDt = Math.min(0.05, Math.max(0, Number(dt) || 0));
    timeSec += safeDt;

    if (giftClaimed && giftOpenT < 1) {
      giftOpenT = Math.min(1, giftOpenT + safeDt / 0.65);
    }

    const night = Number(engine.nightFactor || 0);
    visuals.updateVisuals(timeSec, night, giftOpenT);

    // Keep wearable scarf cleanly mounted across async loads or body/style swaps
    if (scarfEquipped) scarf.sync();

    const p = engine.player;
    if (p && engine.playing && !engine.follow?.fixed) {
      // Check Hidden Holiday Gift proximity (~2.6 m)
      if (!giftClaimed) {
        const g = placements.gift;
        const dGift = Math.hypot(p.x - g.x, p.z - g.z);
        const canInteract = dGift <= g.interactRadius && p.mode !== 'broom' && Math.abs(p.y - g.y) <= 2.2 && !isHudBlocked();
        nearGift = canInteract;
        if (promptBtn) promptBtn.hidden = !canInteract;
      } else {
        nearGift = false;
        if (promptBtn && !promptBtn.hidden) promptBtn.hidden = true;
      }

      // Check Rooftop Reindeer broom-flight discovery
      if (!reindeerSpotted && p.mode === 'broom') {
        const r = placements.reindeer;
        const d3 = Math.hypot(p.x - r.x, p.y - r.y, p.z - r.z);
        if (d3 <= r.discoverRadius && p.y >= r.y - 4.0) {
          spotReindeer();
        }
      }
    } else if (promptBtn && !promptBtn.hidden) {
      nearGift = false;
      promptBtn.hidden = true;
    }
  }

  const origStep = engine.step;
  const baseStep = typeof origStep === 'function' ? origStep.bind(engine) : null;
  const wrappedStep = (dt) => {
    if (baseStep) baseStep(dt);
    update(dt);
  };
  if (baseStep) engine.step = wrappedStep;

  // Initial visual sync so fixed-camera / first-frame shots immediately reflect night factor & claimed state
  visuals.updateVisuals(0, Number(engine.nightFactor || 0), giftOpenT);

  const countDrawCalls = () => visuals.drawCalls + (scarf.mounted ? 1 : 0);
  const countTriangles = () => visuals.triangles + (scarf.mounted ? scarf.triangles : 0);
  const countShadowCasters = () => {
    let n = 0;
    for (const m of visuals.allMeshes) if (m.castShadow) n++;
    if (scarf.mounted && scarf.mesh.castShadow) n++;
    return n;
  };

  const frozenPlacements = Object.freeze({
    tree: Object.freeze({ ...placements.tree, collider: Object.freeze({ ...placements.tree.collider }) }),
    snowman: Object.freeze({ ...placements.snowman, collider: Object.freeze({ ...placements.snowman.collider }) }),
    gift: Object.freeze({ ...placements.gift }),
    reindeer: Object.freeze({ ...placements.reindeer }),
    npc: Object.freeze({ ...placements.npc }),
  });

  const handle = Object.freeze({
    get active() { return !disposed; },
    get placements() { return frozenPlacements; },
    get giftClaimed() { return giftClaimed; },
    get scarfEquipped() { return scarfEquipped; },
    get reindeerSpotted() { return reindeerSpotted; },
    get drawCalls() { return countDrawCalls(); },
    get triangles() { return countTriangles(); },
    get npcLineAdded() { return npcLineAdded; },
    openGift,
    get stats() {
      return Object.freeze({
        drawCalls: countDrawCalls(),
        maxDrawCalls: visuals.drawCalls + 1,
        triangles: countTriangles(),
        maxTriangles: visuals.triangles + scarf.triangles,
        pointLights: visuals.pointLights,
        quality: engine.quality || 'high',
        shadowCasters: countShadowCasters(),
      });
    },
  });

  if (typeof window !== 'undefined') {
    window.__xmas = handle;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    engine.events?.removeEventListener?.('quality', onQuality);
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', onKeyDown, true);
      if (window.__xmas === handle) delete window.__xmas;
    }
    if (engine.step === wrappedStep && origStep) engine.step = origStep;
    promptBtn?.remove();
    promptBtn = null;
    visuals.dispose();
    scarf.dispose();
  }

  void api;
  return { handle, update, dispose };
}
