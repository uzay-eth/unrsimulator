// Touch controls: virtual joystick (bottom-left), drag-to-look (everywhere else), jump / run / emote buttons (bottom-right; src/fly adds the Broom button).
import { h } from './util.js';
import { ICONS } from './icons.js';

export function createTouch(api, { onEmote, isAdv } = {}) {
  const adv = () => !!(isAdv && isAdv());
  const root = h('div', 'touch');
  const look = h('div', 'touch-look');
  const joyZone = h('div', 'joy-zone');
  const joyBase = h('div', 'joy-base');
  const joyKnob = h('div', 'joy-knob');
  joyBase.appendChild(joyKnob); joyZone.appendChild(joyBase);
  const btns = h('div', 'touch-btns');
  const mkBtn = (cls, icon, label) => {
    const b = h('button', 'touch-btn ' + cls); b.type = 'button'; b.innerHTML = icon + `<span class="touch-btn-label">${label}</span>`; b.setAttribute('aria-label', label); b.tabIndex = -1;
    return b;
  };
  const jumpBtn = mkBtn('t-jump', ICONS.jump, 'Jump');
  const runBtn = mkBtn('t-run', ICONS.run, 'Run');
  const emoteBtn = mkBtn('t-emote', ICONS.smile, 'Emote');
  btns.append(runBtn, emoteBtn, jumpBtn);
  root.append(look, joyZone, btns);

  // ---- look: any pointer that starts outside the joystick and the buttons.
  // Short taps select or walk with Adventurer controls or the social menu. Pinch zoom is Adventurer-only.
  const lookPtrs = new Map();
  let lookId = null, tap = null, pinch = 0;
  const pdist = () => { const [a, b] = [...lookPtrs.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  look.addEventListener('pointerdown', (e) => {
    if (lookPtrs.size >= 2) return;
    lookPtrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    look.setPointerCapture(e.pointerId); e.preventDefault();
    if (lookPtrs.size === 1) { lookId = e.pointerId; tap = { id: e.pointerId, t: performance.now(), moved: 0 }; }
    else if (adv()) { tap = null; lookId = null; pinch = pdist(); }
    else tap = null;
  });
  look.addEventListener('pointermove', (e) => {
    const p = lookPtrs.get(e.pointerId); if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
    if (e.pointerId === lookId && (lookPtrs.size === 1 || !adv())) {
      if (tap) tap.moved += Math.abs(dx) + Math.abs(dy);
      if (dx || dy) api.input.setLook(dx, dy);
    } else if (lookPtrs.size === 2 && pinch) {
      const d = pdist();
      if (api.input.zoom && Math.abs(pinch - d) > 0.5) api.input.zoom((pinch - d) / 60);
      pinch = d;
    }
    e.preventDefault();
  });
  const lookEnd = (e) => {
    if (!lookPtrs.has(e.pointerId)) return;
    if (tap && e.pointerId === tap.id && e.type === 'pointerup' && tap.moved < 8 && performance.now() - tap.t < 250 && (adv() || api.attachSocial) && api.input.tapAt) api.input.tapAt(e.clientX, e.clientY);
    lookPtrs.delete(e.pointerId); tap = null; pinch = 0; if (e.pointerId === lookId || lookPtrs.size === 0) lookId = null;
  };
  look.addEventListener('pointerup', lookEnd); look.addEventListener('pointercancel', lookEnd); look.addEventListener('lostpointercapture', lookEnd);

  // ---- joystick
  let joyId = null, cx = 0, cy = 0, R = 48, lastX = 0, lastY = 0;
  function joyMove(e) {
    let dx = e.clientX - cx, dy = e.clientY - cy;
    const d = Math.hypot(dx, dy);
    if (d > R) { dx = dx / d * R; dy = dy / d * R; }
    joyKnob.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
    let x = dx / R, y = -dy / R;
    if (Math.hypot(x, y) < 0.1) { x = 0; y = 0; }
    if (x !== lastX || y !== lastY) { lastX = x; lastY = y; api.input.setJoystick(x, y); }
  }
  function joyRelease() {
    joyId = null; lastX = 0; lastY = 0;
    joyKnob.style.transform = 'translate(0px, 0px)'; joyBase.classList.remove('is-active');
    api.input.setJoystick(0, 0);
  }
  joyZone.addEventListener('pointerdown', (e) => {
    if (joyId !== null) return;
    joyId = e.pointerId;
    const r = joyBase.getBoundingClientRect();
    cx = r.left + r.width / 2; cy = r.top + r.height / 2; R = r.width * 0.4;
    joyZone.setPointerCapture(e.pointerId); joyBase.classList.add('is-active');
    joyMove(e); e.preventDefault();
  });
  joyZone.addEventListener('pointermove', (e) => { if (e.pointerId === joyId) { joyMove(e); e.preventDefault(); } });
  const joyEnd = (e) => { if (e.pointerId === joyId) joyRelease(); };
  joyZone.addEventListener('pointerup', joyEnd); joyZone.addEventListener('pointercancel', joyEnd); joyZone.addEventListener('lostpointercapture', joyEnd);

  // ---- buttons
  const press = (btn, fn) => {
    btn.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); btn.classList.add('is-down'); fn(); });
    const up = () => btn.classList.remove('is-down');
    btn.addEventListener('pointerup', up); btn.addEventListener('pointercancel', up); btn.addEventListener('pointerleave', up);
  };
  press(jumpBtn, () => api.input.jump());
  let running = false;
  press(runBtn, () => { running = !running; runBtn.classList.toggle('is-on', running); runBtn.setAttribute('aria-pressed', String(running)); api.input.toggleRun(running); });
  runBtn.setAttribute('aria-pressed', 'false');
  press(emoteBtn, () => { if (onEmote) onEmote(); });

  for (const el of [look, joyZone, btns]) el.addEventListener('contextmenu', (e) => e.preventDefault());

  // no page scroll / zoom while playing (scrollable panels opt back in with .allow-scroll)
  const blockMove = (e) => { if (!e.target.closest || !e.target.closest('.allow-scroll')) e.preventDefault(); };
  document.addEventListener('touchmove', blockMove, { passive: false });
  for (const t of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(t, (e) => e.preventDefault());

  return {
    el: root,
    setVisible(v) { root.hidden = !v; if (!v) { joyRelease(); lookId = null; } },
    syncMode() { /* the Broom button is src/fly's and keeps its own lit state */ },
    reset() { joyRelease(); },
  };
}
