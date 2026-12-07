// Broom flight HUD & phone controls (src/fly).
// Mounts the toolbar button (where the Bike button was), updates mode chip, shows desktop flight hint,
// and mounts phone Climb / Dive / Broom touch buttons inside .touch-btns.
import './fly.css';

export const BROOM_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20 15 9"/><path d="m14 6 4 4"/><path d="M15 9c2.5-1.2 4.8-.6 6 1-1.6 1.2-3.5 3.2-5 4.8-1.4-1.3-2.5-2.8-1-5.8Z"/><path d="M17.5 11.5 20 9"/></svg>';
const CLIMB_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 15 6-6 6 6"/><path d="M12 9v10"/></svg>';
const DIVE_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/><path d="M12 5v10"/></svg>';

function mkEl(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}

function noStickyFocus(el) {
  el.addEventListener('pointerdown', () => { /* keep canvas focus on click */ });
  el.addEventListener('click', () => el.blur());
}

export function createFlyUI({ api, flyApi, hudRoot, toolsEl, modeChip, touchEl }) {
  // 1. Desktop toolbar button right after Search, the place the Bike button had
  let toolBtn = null;
  if (toolsEl) {
    toolBtn = mkEl('button', 'icon-btn tool-mount tool-broom');
    toolBtn.type = 'button';
    toolBtn.innerHTML = BROOM_ICON;
    toolBtn.setAttribute('aria-label', 'Broom (T)');
    toolBtn.title = 'Broom (T)';
    noStickyFocus(toolBtn);
    toolBtn.addEventListener('click', () => flyApi.toggle());
    const searchBtn = toolsEl.querySelector('.tool-search');
    if (searchBtn && searchBtn.nextSibling) toolsEl.insertBefore(toolBtn, searchBtn.nextSibling);
    else toolsEl.appendChild(toolBtn);
  }

  // Append Broom hint to existing desktop controls bar once
  const existingHint = hudRoot?.querySelector('.hud-hint');
  let addedHintSpan = null;
  if (existingHint && !api.isMobile) {
    addedHintSpan = mkEl('span');
    addedHintSpan.innerHTML = '<kbd>T</kbd> broom: fly around campus';
    const jumpSpan = [...existingHint.querySelectorAll('span')].find((s) => s.textContent.includes('jump'));
    if (jumpSpan && jumpSpan.nextSibling) existingHint.insertBefore(addedHintSpan, jumpSpan.nextSibling);
    else existingHint.appendChild(addedHintSpan);
  }

  // 2. Desktop compact in-flight controls pill
  const flyHint = mkEl('div', 'fly-hint');
  flyHint.hidden = true;
  flyHint.innerHTML = '<span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> steer</span><span><kbd>Space</kbd> climb</span><span><kbd>Ctrl</kbd> dive</span><span><kbd>Shift</kbd> dash</span><span><kbd>T</kbd> dismount</span>';
  hudRoot?.appendChild(flyHint);

  // 3. Phone touch controls: Broom toggle + hold-to-Climb and hold-to-Dive buttons
  const touchBtns = touchEl?.querySelector('.touch-btns') || null;
  let touchBroom = null;
  let touchClimb = null;
  let touchDive = null;
  const runLabelEl = touchBtns?.querySelector('.t-run .touch-btn-label') || null;
  const origRunLabel = runLabelEl?.textContent || 'Run';

  const makeHold = (btn, onChange) => {
    let activeId = null;
    const setHeld = (v) => {
      btn.classList.toggle('is-down', v);
      btn.setAttribute('aria-pressed', String(v));
      onChange(v);
    };
    btn.setAttribute('aria-pressed', 'false');
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (activeId !== null) return;
      activeId = e.pointerId;
      try { btn.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      setHeld(true);
    });
    const release = (e) => {
      if (activeId === null || (e && e.pointerId !== activeId)) return;
      activeId = null;
      setHeld(false);
    };
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('lostpointercapture', release);
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
    return () => { activeId = null; setHeld(false); };
  };

  let resetClimb = null;
  let resetDive = null;

  if (touchBtns) {
    const mkTouch = (cls, icon, label) => {
      const b = mkEl('button', 'touch-btn ' + cls);
      b.type = 'button';
      b.innerHTML = icon + `<span class="touch-btn-label">${label}</span>`;
      b.setAttribute('aria-label', label);
      b.tabIndex = -1;
      return b;
    };

    touchBroom = mkTouch('t-broom', BROOM_ICON, 'Broom');
    touchBroom.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      touchBroom.classList.add('is-down');
      flyApi.toggle();
    });
    const upBroom = () => touchBroom.classList.remove('is-down');
    touchBroom.addEventListener('pointerup', upBroom);
    touchBroom.addEventListener('pointercancel', upBroom);
    touchBroom.addEventListener('pointerleave', upBroom);
    touchBroom.addEventListener('contextmenu', (e) => e.preventDefault());

    touchClimb = mkTouch('t-climb', CLIMB_ICON, 'Climb');
    touchClimb.hidden = true;
    resetClimb = makeHold(touchClimb, (held) => flyApi.setTouchClimb(held));

    touchDive = mkTouch('t-dive', DIVE_ICON, 'Dive');
    touchDive.hidden = true;
    resetDive = makeHold(touchDive, (held) => flyApi.setTouchDive(held));

    touchBtns.append(touchBroom, touchDive, touchClimb);
  }

  let lastFlying = false;
  let lastChipKey = '';

  function sync(state) {
    const flying = Boolean(state?.flying);
    const uiRoot = hudRoot?.closest?.('.unr-ui') || null;
    if (flying !== lastFlying) {
      lastFlying = flying;
      uiRoot?.classList.toggle('is-flying', flying);
      toolBtn?.classList.toggle('is-on', flying);
      toolBtn?.setAttribute('aria-pressed', String(flying));
      modeChip?.classList.toggle('is-flying', flying);
      flyHint.hidden = !flying;
      if (touchBroom) {
        touchBroom.classList.toggle('is-on', flying);
        touchBroom.setAttribute('aria-pressed', String(flying));
      }
      if (touchClimb) touchClimb.hidden = !flying;
      if (touchDive) touchDive.hidden = !flying;
      if (runLabelEl) runLabelEl.textContent = flying ? 'Dash' : origRunLabel;
      if (!flying) {
        resetClimb?.();
        resetDive?.();
        lastChipKey = '';
      }
    }

    if (flying && modeChip) {
      const agl = Math.round(state.agl || 0);
      const mph = Math.round((state.speed || 0) * 2.23693629);
      const label = state.grounded ? 'Broom' : `Flying · ${agl} m`;
      const k = `${label}|${mph}`;
      if (k !== lastChipKey) {
        lastChipKey = k;
        modeChip.innerHTML = BROOM_ICON + `<span>${label}</span>`;
        modeChip.title = `Broom flight (${mph} mph, ${agl} m up). Press T or tap to dismount.`;
      }
    }
  }

  function dispose() {
    resetClimb?.();
    resetDive?.();
    toolBtn?.remove();
    addedHintSpan?.remove();
    flyHint?.remove();
    touchBroom?.remove();
    touchClimb?.remove();
    touchDive?.remove();
    if (runLabelEl) runLabelEl.textContent = origRunLabel;
    hudRoot?.closest?.('.unr-ui')?.classList.remove('is-flying');
    modeChip?.classList.remove('is-flying');
  }

  return { sync, dispose, toolBtn, touchBroom, touchClimb, touchDive };
}
