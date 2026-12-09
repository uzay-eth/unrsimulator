// Interactive tutorial HUD overlay (v1 #8):
// One compact translucent glass card showing ONLY the current step's key (desktop) or touch control (phone),
// progress indicator, and Skip button. Suppresses crowded control bars (.hud-hint, .help-hint, .fly-hint)
// while active; highlights the active phone touch button with a subtle pulse ring.
import { h, noStickyFocus } from '../ui/util.js';
import { createTutorialMachine } from './tutorial.js';
import { funnelMark } from '../funnel/index.js';

export function mountTutorial({ engine, api, ui, uiRoot, onFinish }) {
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
    const hudEl = uiRoot.querySelector('.ui-hud') || uiRoot;
    hudEl.append(wrap);
    render(machine.view());
  }

  function update(dt) {
    if (!mounted || !machine.active || !engine.playing) return;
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
    if (isMobile && cur.step?.mobileTarget && !cur.celebrating && (!pulsedEl || !pulsedEl.isConnected)) {
      applyTouchPulse(cur.step.mobileTarget);
    }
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

  return {
    start,
    update,
    skip: () => machine.skip(),
    dispose: cleanup,
    get active() { return machine.active; },
    view: () => machine.view(),
  };
}
