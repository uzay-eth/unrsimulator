// Interactive tutorial HUD overlay (v1 #8):
// One compact translucent glass card showing ONLY the current step's key (desktop) or touch control (phone),
// progress indicator, and Skip button. Suppresses crowded control bars (.hud-hint, .help-hint, .fly-hint)
// while active; highlights the active phone touch button with a subtle pulse ring.
import { h, noStickyFocus } from '../ui/util.js';
import { createTutorialMachine } from './tutorial.js';
import { funnelMark } from '../funnel/index.js';
import { buildingAt, waterAt } from '../year/chapter/geometry.js';
import { QUAD_SPAWN_FALLBACK } from '../engine/spawn.js';

const r2 = (v) => Math.round(v * 100) / 100;

/**
 * Nearest clear walkable ground to (x, z): outside every building footprint, out of the water, off solid
 * colliders, and not on a raised surface (collider top more than 1.5 m above the terrain). A point that is
 * already clear stays put; otherwise rings spiral out to 60 m; the last resort is a clear Quad lawn point.
 * Pure (world.json + collision/heightAt callbacks), so Node tests run it directly on public/data/world.json.
 * -> { x, z }
 */
export function findSafeLandingGround(world, x, z, collision, heightAt) {
  const hAt = typeof heightAt === 'function' ? heightAt : () => 0;
  const solidAt = (px, pz) => !!(collision && typeof collision.solidAt === 'function' && collision.solidAt(px, hAt(px, pz) + 1.0, pz));
  const topUnder = (px, pz) => (collision && typeof collision.topUnder === 'function') ? collision.topUnder(px, pz, hAt(px, pz) + 80) : -Infinity;
  const clear = (px, pz) => {
    if (!Number.isFinite(px) || !Number.isFinite(pz)) return false;
    if (world && (buildingAt(world, px, pz) || waterAt(world, px, pz))) return false;
    if (solidAt(px, pz)) return false;
    if (topUnder(px, pz) > hAt(px, pz) + 1.5) return false;
    return true;
  };
  if (clear(x, z)) return { x: r2(x), z: r2(z) };
  for (let r = 1.5; r <= 60; r += 1.5) {
    const n = Math.max(8, Math.round(r * 4));
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      const px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
      if (clear(px, pz)) return { x: r2(px), z: r2(pz) };
    }
  }
  const qx = QUAD_SPAWN_FALLBACK.x, qz = QUAD_SPAWN_FALLBACK.z;
  if (clear(qx, qz)) return { x: qx, z: qz };
  return { x: r2(x), z: r2(z) };
}

export function mountTutorial({ engine, api, ui, uiRoot, onFinish, compact = false }) {
  const isMobile = !!api.isMobile;
  const broomEnabled = Boolean(api.fly);

  const wrap = h('div', 'onb-tut');
  wrap.setAttribute('role', 'status');
  wrap.setAttribute('aria-live', 'polite');

  const topRow = h('div', 'onb-tut-top');
  const progress = h('span', 'onb-tut-prog');
  const dots = h('div', 'onb-tut-dots');
  const skipBtn = noStickyFocus(h('button', 'onb-tut-skip', 'Skip'));
  skipBtn.type = 'button';
  skipBtn.setAttribute('aria-label', 'Skip tutorial');
  topRow.append(progress, dots, skipBtn);

  const mainRow = h('div', 'onb-tut-main');
  const keysEl = h('div', 'onb-tut-keys');
  const textCol = h('div', 'onb-tut-text');
  const titleEl = h('div', 'onb-tut-title');
  const hintEl = h('div', 'onb-tut-hint');
  textCol.append(titleEl, hintEl);
  const checkEl = h('div', 'onb-tut-check', '✓');
  checkEl.setAttribute('aria-hidden', 'true');
  mainRow.append(keysEl, textCol, checkEl);

  wrap.append(topRow, mainRow);

  let mounted = false;
  let pulsedEl = null;

  function clearPulse() {
    if (pulsedEl) {
      pulsedEl.classList.remove('onb-touch-pulse');
      pulsedEl = null;
    }
  }

  function applyTouchPulse(selector) {
    clearPulse();
    if (!isMobile || !selector) return;
    const el = uiRoot.querySelector(selector);
    if (el) {
      el.classList.add('onb-touch-pulse');
      pulsedEl = el;
    }
  }

  // the first-session funnel (src/funnel): each completed step once, by its exact id
  const funnelDone = new Set();
  function noteSteps(view) {
    for (const id of view?.completedSteps || []) {
      if (funnelDone.has(id)) continue;
      funnelDone.add(id);
      funnelMark(`tut:${id}`);
    }
  }

  function render(view) {
    noteSteps(view);
    if (!view.active || !view.step) {
      cleanup();
      return;
    }
    const { step, index, total, celebrating } = view;
    wrap.dataset.step = step.id;
    wrap.classList.toggle('is-done', celebrating);

    progress.textContent = `Step ${index + 1} of ${total}`;
    if (dots.childElementCount !== total) {
      dots.textContent = '';
      for (let i = 0; i < total; i++) dots.append(h('span', 'onb-tut-dot'));
    }
    for (let i = 0; i < dots.childElementCount; i++) {
      const d = dots.children[i];
      d.classList.toggle('is-past', i < index);
      d.classList.toggle('is-cur', i === index);
    }

    keysEl.textContent = '';
    if (isMobile) {
      const pill = h('span', 'onb-tut-touch-pill', step.mobileControl);
      keysEl.append(pill);
      titleEl.textContent = step.title;
      hintEl.textContent = step.mobileHint;
      applyTouchPulse(celebrating ? null : step.mobileTarget);
    } else {
      for (const k of step.desktopKeys) {
        const kbd = h('kbd', 'onb-tut-kbd', k);
        if (k.length > 2) kbd.classList.add('is-wide');
        keysEl.append(kbd);
      }
      titleEl.textContent = step.title;
      hintEl.textContent = step.desktopHint;
    }
  }

  function cleanup() {
    clearPulse();
    uiRoot.classList.remove('onb-tut-active');
    uiRoot.querySelector('.ui-hud')?.classList.remove('calm-hints');
    if (mounted && wrap.parentNode) wrap.parentNode.removeChild(wrap);
    mounted = false;
  }

  const machine = createTutorialMachine({
    broomEnabled,
    compact,
    isMobile,
    onChange: render,
    onFinish(result) {
      noteSteps(result);
      funnelMark(result.status === 'skipped' ? 'tut:skipped' : 'tut:done');
      cleanup();
      if (result.status === 'done') {
        ui.showToast?.(isMobile
          ? "You're all set! Open Controls & help in the menu anytime."
          : "You're all set! Press H anytime for controls and help.");
      }
      onFinish?.(result);
    },
  });

  skipBtn.addEventListener('click', () => machine.skip());

  function start() {
    if (mounted || !machine.active) return;
    mounted = true;
    uiRoot.classList.add('onb-tut-active');
    const staleToast = uiRoot.querySelector?.('.toast');
    if (staleToast && staleToast.dataset?.onboarding !== '1') { staleToast.hidden = true; staleToast.classList?.remove('show'); }
    const hudEl = uiRoot.querySelector('.ui-hud') || uiRoot;
    hudEl.append(wrap);
    render(machine.view());
  }

  // broom-land rooftop guard: armed during the broom-land step and kept active for ~5 s after dismounting (even
  // after tutorial cleanup unmounts the card) so a player who dismounts over a building or tall walled rooftop
  // is placed onto the nearest clear walkable ground instead of being stranded. Never runs while mounted on broom.
  let landGuardT = 0;
  function rooftopGuard(p) {
    if (!p || p.mode === 'broom' || p.mode === 'horse' || p.mode === 'bike') return false;
    const world = engine.world || engine.ctx?.world;
    const heightAt = engine.ctx?.heightAt;
    if (!world || typeof heightAt !== 'function') return false;
    const gy = heightAt(p.x, p.z);
    if (!Number.isFinite(gy)) return false;
    const col = engine.collision || engine.ctx?.collision;
    const maxRoofY = Math.max((Number.isFinite(p.y) ? p.y : gy) + 1, gy + 80);
    const top = col && typeof col.topUnder === 'function' ? col.topUnder(p.x, p.z, maxRoofY) : -Infinity;
    const overBuilding = !!buildingAt(world, p.x, p.z);
    const overRoof = top > gy + 1.5;
    const groundedHigh = !!p.grounded && p.y > gy + 1.6;
    if (!overBuilding && !overRoof && !groundedHigh) {
      if (p.grounded) landGuardT = 0; // safely landed on clear terrain
      return false;
    }
    const spot = findSafeLandingGround(world, p.x, p.z, col, heightAt);
    p.x = spot.x; p.z = spot.z;
    const ny = heightAt(spot.x, spot.z);
    const groundTop = col && typeof col.topUnder === 'function' ? col.topUnder(spot.x, spot.z, ny + 0.6) : -Infinity;
    p.y = Math.max(ny, groundTop <= ny + 1.5 ? groundTop : -Infinity);
    p.vx = 0; p.vz = 0; p.vy = 0; p.grounded = true;
    landGuardT = 0;
    return true;
  }

  function update(dt) {
    if (!engine.playing) return;
    const active = mounted && machine.active;
    if (!active && landGuardT <= 0) return;
    const p = engine.player;
    if (!p) return;
    const flyState = api.fly?.getState?.() || null;
    let agl = 0;
    if (flyState && Number.isFinite(flyState.agl)) {
      agl = flyState.agl;
    } else if (typeof engine.ctx?.heightAt === 'function') {
      const gy = engine.ctx.heightAt(p.x, p.z);
      if (Number.isFinite(gy)) agl = Math.max(0, p.y - gy);
    }
    // Re-attach touch button pulse if fly touch buttons mounted lazily after HUD show
    const cur = machine.view();
    if (active && cur.step?.id === 'broom-land') landGuardT = 5;
    if (active && isMobile && cur.step?.mobileTarget && !cur.celebrating && (!pulsedEl || !pulsedEl.isConnected)) {
      applyTouchPulse(cur.step.mobileTarget);
    }
    if (active) {
      machine.step(dt, {
        x: p.x,
        y: p.y,
        z: p.z,
        speed: p.speed,
        running: !!p.running,
        grounded: !!p.grounded,
        mode: p.mode,
        yaw: engine.follow?.yaw ?? 0,
        pitch: engine.follow?.pitch ?? 0,
        agl,
        lastLookTime: engine.input?.lastLookTime ?? -1e9,
        camTurn: engine.input?.camTurn?.() ?? 0,
      });
    }
    const after = machine.view();
    if (after.active && after.step?.id === 'broom-land') landGuardT = 5;
    else if (landGuardT > 0 && p.mode !== 'broom') landGuardT = Math.max(0, landGuardT - Math.max(0, Number(dt) || 0));
    if (landGuardT > 0 && p.mode !== 'broom') rooftopGuard(p);
  }

  return {
    start,
    update,
    skip: () => machine.skip(),
    dispose: cleanup,
    get active() { return machine.active; },
    view: () => machine.view(),
  };
}
