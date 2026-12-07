// Loading screen (never looks frozen) and the thin progress strip used if loading continues behind the title.
import { h } from './util.js';

const TIPS_DESKTOP = ['Press T to hop on the broom and fly around campus.', 'Press M for the map, / to search for a building.', 'Hold Shift to run, Space to jump.', 'The sky follows the real time in Reno.'];
const TIPS_PHONE = ['Tap the mini-map for the full map and search.', 'Drag anywhere to look around.', 'Tap the broom button to fly around campus.', 'The sky follows the real time in Reno.'];

export function createLoading(title, isMobile) {
  const root = h('div', 'ui-loading');
  const brand = h('div', 'load-brand');
  const words = String(title).split(' ');
  brand.append(h('span', 'brand-a', words[0]), h('span', 'brand-b', words.slice(1).join(' ')));
  const track = h('div', 'load-track'); track.setAttribute('role', 'progressbar'); track.setAttribute('aria-valuemin', '0'); track.setAttribute('aria-valuemax', '100');
  const fill = h('div', 'load-fill'); track.appendChild(fill);
  const row = h('div', 'load-row');
  const label = h('div', 'load-label', 'Starting');
  const pct = h('div', 'load-pct', '0%');
  row.append(label, pct);
  const tip = h('div', 'load-tip');
  root.append(brand, track, row, tip);

  const strip = h('div', 'ui-strip'); strip.hidden = true;
  const stripFill = h('div', 'ui-strip-fill'); const stripLabel = h('div', 'ui-strip-label');
  strip.append(stripFill, stripLabel);

  const tips = isMobile ? TIPS_PHONE : TIPS_DESKTOP;
  let target = 0, shown = 0, lastLabel = '', t0 = performance.now(), lastChange = t0, mode = 'screen', raf = 0, tipI = Math.floor(Math.random() * tips.length), tipT = 0, last = t0, dots = 0;
  tip.textContent = tips[tipI];

  function frame(now) {
    if (mode === 'none' || (mode === 'strip' && strip.hidden)) { raf = 0; return; }
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    shown += (target - shown) * Math.min(1, dt * 5);
    if (Math.abs(target - shown) < 0.0005) shown = target;
    const p = Math.round(shown * 100);
    if (mode === 'screen') {
      fill.style.transform = `scaleX(${Math.max(0.02, shown)})`;
      pct.textContent = p + '%';
      track.setAttribute('aria-valuenow', String(p));
      dots = Math.floor(now / 400) % 4;
      const stalled = (now - lastChange) / 1000;
      label.textContent = lastLabel + '.'.repeat(dots) + (stalled > 8 ? `  (${Math.round(stalled)} s, still working)` : '');
      tipT += dt;
      if (tipT > 3.6) { tipT = 0; tipI = (tipI + 1) % tips.length; tip.classList.add('swap'); setTimeout(() => { tip.textContent = tips[tipI]; tip.classList.remove('swap'); }, 220); }
    } else {
      stripFill.style.transform = `scaleX(${Math.max(0.02, shown)})`;
      stripLabel.textContent = lastLabel + '.'.repeat(Math.floor(now / 400) % 4);
    }
    raf = requestAnimationFrame(frame);
  }
  function kick() { if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); } }
  kick();

  return {
    el: root, strip,
    setProgress(f, text) {
      const v = Math.max(0, Math.min(1, Number(f) || 0));
      if (text && text !== lastLabel) { lastLabel = text; lastChange = performance.now(); }
      else if (!lastLabel) lastLabel = text || 'Loading';
      if (v !== target) lastChange = performance.now();
      target = v;
      if (mode === 'strip') { strip.hidden = v >= 1; if (v >= 1) { shown = 1; } }
      kick();
    },
    /** Hide the full-screen loader (title appears); later progress shows as a strip. */
    toTitle() {
      mode = 'strip'; root.classList.add('hide');
      setTimeout(() => { root.hidden = true; }, 500);
      strip.hidden = target >= 1;
      kick();
    },
    hideAll() { mode = 'none'; root.hidden = true; strip.hidden = true; },
  };
}
