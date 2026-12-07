// The level-up moment and the scroll sound. A column of light and rising sparks around the player's body (three.js,
// made here, no textures fetched), a banner, and two short chimes synthesised with WebAudio (no sound files).
import {
  AdditiveBlending, CanvasTexture, CylinderGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial, PlaneGeometry,
  Sprite, SpriteMaterial,
} from 'three';
import { h } from '../ui/util.js';

let actx = null;
function audio() {
  if (actx) return actx;
  const A = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!A) return null;
  try { actx = new A(); } catch { actx = null; }
  return actx;
}
// notes: [[frequency Hz, start s, length s], ...]
function chime(notes, gain = 0.07) {
  const a = audio();
  if (!a) return;
  if (a.state === 'suspended') a.resume().catch(() => {});
  const t0 = a.currentTime + 0.02;
  for (const [f, s, d] of notes) {
    const o = a.createOscillator(); const g = a.createGain();
    o.type = 'triangle'; o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t0 + s);
    g.gain.exponentialRampToValueAtTime(gain, t0 + s + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + s + d);
    o.connect(g).connect(a.destination);
    o.start(t0 + s); o.stop(t0 + s + d + 0.05);
  }
}
export const sounds = {
  scroll: () => chime([[659, 0, 0.35], [988, 0.09, 0.5]], 0.05),
  levelUp: () => chime([[523, 0, 0.5], [659, 0.12, 0.5], [784, 0.24, 0.6], [1047, 0.38, 0.9]], 0.06),
  invite: () => chime([[880, 0, 0.25], [880, 0.18, 0.25]], 0.04),
};

// a vertical fade, soft at both ends (a beam of light in the air, not a tube)
function glowTexture(rgb) {
  const c = document.createElement('canvas'); c.width = 4; c.height = 64;
  const g = c.getContext('2d'); const gr = g.createLinearGradient(0, 0, 0, 64);
  gr.addColorStop(0, `rgba(${rgb},0)`); gr.addColorStop(0.45, `rgba(${rgb},.45)`); gr.addColorStop(0.85, `rgba(${rgb},.7)`); gr.addColorStop(1, `rgba(${rgb},.15)`);
  g.fillStyle = gr; g.fillRect(0, 0, 4, 64);
  return new CanvasTexture(c);
}
// a feathered halo on the ground
function haloTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'); const gr = g.createRadialGradient(32, 32, 6, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,240,200,0)'); gr.addColorStop(0.55, 'rgba(255,224,150,.55)'); gr.addColorStop(0.75, 'rgba(255,214,130,.35)'); gr.addColorStop(1, 'rgba(255,214,130,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return new CanvasTexture(c);
}
function sparkTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 32;
  const g = c.getContext('2d'); const gr = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  gr.addColorStop(0, 'rgba(255,255,235,1)'); gr.addColorStop(0.35, 'rgba(255,220,130,.8)'); gr.addColorStop(1, 'rgba(255,200,90,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 32, 32);
  return new CanvasTexture(c);
}

// -> { play(), update(dt), get active }. Follows the player while it plays.
export function createLevelUpFx(engine) {
  let group = null, t = -1, column, core, ring, sparks = [], frozen = false;
  const DUR = 2.4;
  function build() {
    group = new Group(); group.name = 'mmo-levelup';
    // warm gold outside, a cool silver-white core (the game's accent colours), ground halo, sparks of mixed sizes
    const mat = (rgb) => new MeshBasicMaterial({ map: glowTexture(rgb), transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide });
    column = new Mesh(new CylinderGeometry(0.8, 0.95, 3.2, 32, 1, true), mat('255,214,130')); column.position.y = 1.6;
    core = new Mesh(new CylinderGeometry(0.32, 0.4, 3.2, 24, 1, true), mat('225,236,255')); core.position.y = 1.6;
    ring = new Mesh(new PlaneGeometry(2.6, 2.6), new MeshBasicMaterial({ map: haloTexture(), transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.05;
    const sm = new SpriteMaterial({ map: sparkTexture(), transparent: true, depthWrite: false, blending: AdditiveBlending });
    for (let i = 0; i < 28; i++) { const s = new Sprite(sm); s.raycast = () => {}; s.scale.setScalar(0.10 + ((i * 7) % 8) * 0.02); s.userData = { a: (i / 28) * Math.PI * 2, d: (i % 4) * 0.07 }; sparks.push(s); group.add(s); }
    group.add(column, core, ring);
    group.visible = false;
    engine.scene.add(group);
  }
  return {
    play() { if (!group) build(); t = 0; frozen = false; group.visible = true; },
    get active() { return t >= 0; },
    // frame strips: hold the effect at a fixed time (seconds) until play() or seek(-1)
    seek(s) { if (!group) build(); frozen = s >= 0; t = s; group.visible = s >= 0; if (s >= 0) this.update(0); },
    update(dt) {
      if (t < 0 || !group) return;
      if (!frozen) t += dt;
      const p = engine.player;
      group.position.set(p.x, p.y ?? engine.ctx.heightAt(p.x, p.z), p.z);
      const k = t / DUR;
      const fade = k < 0.15 ? k / 0.15 : 1 - Math.max(0, (k - 0.55) / 0.45);
      column.material.opacity = 0.45 * fade; column.scale.set(1 + k * 0.25, 0.4 + Math.min(1, k * 3) * 0.8, 1 + k * 0.25); column.position.y = 1.6 * column.scale.y;
      core.material.opacity = 0.35 * fade; core.scale.set(1, column.scale.y, 1); core.position.y = column.position.y;
      ring.material.opacity = 0.8 * (1 - k); ring.scale.setScalar(0.6 + k * 1.6);
      for (const s of sparks) {
        const u = Math.max(0, k - s.userData.d);
        const a = s.userData.a + u * 7;
        const r = 0.55 + 0.35 * Math.sin(u * 5 + s.userData.a);
        s.position.set(Math.cos(a) * r, 0.2 + u * 3.6, Math.sin(a) * r);
        s.material.opacity = fade;
      }
      if (t >= DUR && !frozen) { t = -1; group.visible = false; }
    },
  };
}

// The banner over the middle of the screen: "Level 5" with the new scrolls named under it.
// Queues while the first-visit tutorial card (.onb-tut-active) is on screen so big banner text never crosses it.
export function createBanner(parent) {
  const el = h('div', 'mmo-banner'); el.hidden = true; el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite');
  const k = h('div', 'mmo-banner-k', 'Level up'); const n = h('div', 'mmo-banner-n'); const s = h('div', 'mmo-banner-s');
  el.append(h('i', 'mmo-banner-flare'), k, n, s);
  parent.append(el);
  let timer = 0;
  let queued = null;
  let unsubDone = null;
  const tutActive = () => !!parent?.closest?.('.onb-tut-active');
  const present = (level, sub) => {
    n.textContent = 'Level ' + level; s.textContent = sub || '';
    el.hidden = false; el.classList.remove('go'); void el.offsetWidth; el.classList.add('go');
    clearTimeout(timer); timer = setTimeout(() => { el.hidden = true; }, 3200);
  };
  const clearWait = () => {
    if (unsubDone) { unsubDone(); unsubDone = null; }
  };
  const flush = () => {
    clearWait();
    if (!queued || tutActive()) return;
    if (parent?.querySelector?.('.mmo-qdone:not([hidden])')) { queued = null; return; }
    const next = queued; queued = null;
    present(next.level, next.sub);
  };
  return {
    show(level, sub) {
      if (tutActive()) {
        queued = { level, sub: sub || '' };
        if (!unsubDone && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
          const onDone = () => flush();
          window.addEventListener('unr:onboard-done', onDone, { once: true });
          unsubDone = () => window.removeEventListener('unr:onboard-done', onDone);
        }
        return;
      }
      queued = null;
      clearWait();
      present(level, sub);
    },
    hide() {
      queued = null;
      clearWait();
      clearTimeout(timer); timer = 0; el.hidden = true; el.classList.remove('go');
    },
    el,
  };
}
