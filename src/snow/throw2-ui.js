// Wave 3 Throw2 visual feedback & aiming HUD overlay (mounted ONLY when VITE_THROW2=1).
// Zero audio; all elements are pointer-events: none except the phone Cancel pill while aiming.
const RING_R = 29;
const RING_C = 2 * Math.PI * RING_R;

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

export function createThrow2UI({ hudRoot, isMobile = false }) {
  if (!hudRoot) {
    return {
      updateReticle() {},
      hideReticle() {},
      setArmedBadge() {},
      setTouchCancel() {},
      isPointInCancel() { return false; },
      flashHitmarker() {},
      spawnScorePop() {},
      flashGotHit() {},
      update() {},
      dispose() {},
    };
  }

  const layer = el('div', 'snow-throw2-layer');
  hudRoot.classList?.add?.('is-throw2');

  // 1. Crisp aim reticle (wide open-center framing halo when locked on target so avatar stays clearly visible)
  const reticle = el('div', 'snow-t2-reticle');
  reticle.hidden = true;
  reticle.innerHTML = `
    <svg class="snow-t2-ret-svg" viewBox="0 0 68 68" aria-hidden="true">
      <circle class="snow-t2-ret-track" cx="34" cy="34" r="${RING_R}" />
      <circle class="snow-t2-ret-fill" cx="34" cy="34" r="${RING_R}"
        stroke-dasharray="${RING_C.toFixed(1)}" stroke-dashoffset="${RING_C.toFixed(1)}" />
      <path class="snow-t2-ret-ticks" d="M34 1v4M34 63v4M1 34h4M63 34h4" />
      <circle class="snow-t2-ret-dot" cx="34" cy="34" r="2.2" />
    </svg>
    <div class="snow-t2-ret-tag" hidden></div>
  `;
  const retFill = reticle.querySelector('.snow-t2-ret-fill');
  const retTag = reticle.querySelector('.snow-t2-ret-tag');

  // 2. Crisp expanding hitmarker X (sound-free hit confirmation!)
  const hitmark = el('div', 'snow-t2-hitmark');
  hitmark.hidden = true;
  hitmark.innerHTML = `
    <svg viewBox="0 0 44 44" aria-hidden="true">
      <path d="M9 9L17 17M35 9L27 17M9 35L17 27M35 35L27 27" />
    </svg>
  `;

  // 3. Frost edge vignette flash when local player takes a hit
  const frost = el('div', 'snow-t2-frost');

  // 4. Floating world-space / screen-space score pops pool
  const popsWrap = el('div', 'snow-t2-pops');
  const activePops = [];

  // 5. Desktop ready/duel-aim status pill (compact, clear control cue)
  const modePill = el('div', 'snow-t2-mode');
  modePill.hidden = true;

  // 6. Phone touch Cancel × pill (appears only while thumb holds Throw)
  const cancelPill = el('div', 'snow-t2-cancel');
  cancelPill.hidden = true;
  cancelPill.innerHTML = '<span class="snow-t2-cancel-x" aria-hidden="true">×</span><span>Cancel</span>';

  layer.append(frost, popsWrap, reticle, hitmark, modePill, cancelPill);
  hudRoot.append(layer);

  let hitmarkTimer = null;
  let frostTimer = null;

  function updateReticle({
    x,
    y,
    fastball = 0,
    state = 'ground', // 'ground' | 'target' | 'duel' | 'blocked'
    label = '',
    distM = null,
    readyOnly = false,
  }) {
    reticle.hidden = false;
    const cx = Math.round(x);
    const cy = Math.round(y);
    const W = typeof window !== 'undefined' ? window.innerWidth : 1280;
    reticle.style.transform = `translate3d(${cx}px, ${cy}px, 0)`;
    reticle.classList.toggle('is-target', state === 'target');
    reticle.classList.toggle('is-duel', state === 'duel');
    reticle.classList.toggle('is-blocked', state === 'blocked');
    reticle.classList.toggle('is-fastball', fastball >= 0.92 && !readyOnly);
    reticle.classList.toggle('is-ready', !!readyOnly);
    // Keep target tag on the clear side of the open-center ring (clear of 3D ground marker at feet & throw arc):
    // right side when target is right of center (away from avatar on left) or near left edge; left side otherwise.
    const preferRight = (cx > W * 0.52 && cx < W - 180) || cx < Math.min(180, W * 0.34);
    reticle.classList.toggle('is-tag-right', preferRight);

    const pct = readyOnly ? 0 : Math.max(0, Math.min(1, Number(fastball) || 0));
    retFill.style.strokeDashoffset = (RING_C * (1 - pct)).toFixed(1);

    if (label) {
      retTag.hidden = false;
      retTag.textContent = Number.isFinite(distM) ? `${label} · ${Math.round(distM)} m` : label;
    } else if (state === 'blocked') {
      retTag.hidden = false;
      retTag.textContent = 'Blocked';
    } else {
      retTag.hidden = true;
      retTag.textContent = '';
    }
  }

  function hideReticle() {
    reticle.hidden = true;
    retTag.hidden = true;
    retTag.textContent = '';
  }

  function positionModePill() {
    if (modePill.hidden || isMobile) return;
    const hint = hudRoot.querySelector?.('.hud-hint');
    if (hint && typeof window !== 'undefined' && typeof getComputedStyle === 'function') {
      const st = getComputedStyle(hint);
      const r = hint.getBoundingClientRect();
      if (st.display !== 'none' && st.visibility !== 'hidden' && parseFloat(st.opacity) > 0.05 && r.height > 4 && r.top > 80) {
        modePill.style.bottom = `${Math.max(108, Math.round(window.innerHeight - r.top + 10))}px`;
        return;
      }
    }
    modePill.style.bottom = '';
  }

  function setArmedBadge(text) {
    if (!text || isMobile) {
      modePill.hidden = true;
      modePill.style.bottom = '';
      return;
    }
    modePill.hidden = false;
    modePill.textContent = text;
    positionModePill();
  }

  function setTouchCancel(visible, hovered = false) {
    cancelPill.hidden = !visible;
    cancelPill.classList.toggle('is-hot', !!(visible && hovered));
  }

  function isPointInCancel(clientX, clientY) {
    if (cancelPill.hidden) return false;
    const r = cancelPill.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const pad = 16;
    return clientX >= r.left - pad && clientX <= r.right + pad && clientY >= r.top - pad && clientY <= r.bottom + pad;
  }

  function flashHitmarker({ x, y, duel = false } = {}) {
    const W = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const H = typeof window !== 'undefined' ? window.innerHeight : 720;
    const cx = Math.max(36, Math.min(W - 36, Number.isFinite(x) ? x : W * 0.5));
    const cy = Math.max(36, Math.min(H - 36, Number.isFinite(y) ? y : H * 0.45));
    hitmark.style.transform = `translate3d(${Math.round(cx)}px, ${Math.round(cy)}px, 0)`;
    hitmark.classList.toggle('is-duel', !!duel);
    hitmark.hidden = false;
    hitmark.classList.remove('go');
    void hitmark.offsetWidth;
    hitmark.classList.add('go');
    if (hitmarkTimer) clearTimeout(hitmarkTimer);
    hitmarkTimer = setTimeout(() => {
      hitmark.hidden = true;
      hitmark.classList.remove('go');
      hitmarkTimer = null;
    }, 300);
  }

  function spawnScorePop({ text, worldPos = null, screenPos = null, kind = 'hit', offsetX = 0, follow = null } = {}) {
    if (!text) return;
    if (activePops.length >= 6) {
      const oldest = activePops.shift();
      oldest.node.remove();
    }
    const node = el('div', `snow-t2-pop is-${kind}`, text);
    popsWrap.append(node);
    const W = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const H = typeof window !== 'undefined' ? window.innerHeight : 720;
    const rawSx = Number.isFinite(screenPos?.[0]) ? screenPos[0] : W * 0.5;
    let sy = Number.isFinite(screenPos?.[1]) ? screenPos[1] : H * 0.4;
    // On short desktop viewports, keep SPLATTED! cleanly above visible .hud-hint
    if (kind === 'got' && !isMobile) {
      const hint = hudRoot.querySelector?.('.hud-hint');
      if (hint && typeof getComputedStyle === 'function') {
        const st = getComputedStyle(hint);
        const hr = hint.getBoundingClientRect();
        if (st.display !== 'none' && parseFloat(st.opacity) > 0.05 && hr.height > 4 && hr.top > 120) {
          sy = Math.min(sy, hr.top - 52);
        }
      }
    }
    const ox = Number(offsetX) || 0;
    const effOx = ox > 0 && rawSx + ox > W - 64 ? -ox : ox;
    const sx = Math.max(54, Math.min(W - 54, rawSx + effOx));
    node.style.transform = `translate3d(${Math.round(sx)}px, ${Math.round(sy)}px, 0) translate(-50%, -50%)`;
    activePops.push({
      node,
      worldPos: worldPos ? [worldPos[0], worldPos[1], worldPos[2]] : null,
      follow: typeof follow === 'function' ? follow : null, // the anchor anew each frame (the own CHILLED! pop)
      sx,
      sy,
      offsetX: effOx,
      age: 0,
      dur: 0.9,
    });
  }

  function flashGotHit() {
    frost.classList.remove('go');
    void frost.offsetWidth;
    frost.classList.add('go');
    if (frostTimer) clearTimeout(frostTimer);
    frostTimer = setTimeout(() => {
      frost.classList.remove('go');
      frostTimer = null;
    }, 380);
  }

  let modeCheckAcc = 0;

  function update(dt, projectWorld = null) {
    if (!modePill.hidden && !isMobile) {
      modeCheckAcc += dt;
      if (modeCheckAcc >= 0.25) {
        modeCheckAcc = 0;
        positionModePill();
      }
    }
    if (!activePops.length) return;
    const W = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const H = typeof window !== 'undefined' ? window.innerHeight : 720;
    for (let i = activePops.length - 1; i >= 0; i--) {
      const p = activePops[i];
      p.age += dt;
      if (p.age >= p.dur) {
        p.node.remove();
        activePops.splice(i, 1);
        continue;
      }
      const u = p.age / p.dur;
      let sx = p.sx;
      let sy = p.sy;
      if (p.follow) { try { const w = p.follow(); if (Array.isArray(w)) p.worldPos = w; } catch { /* keeps its last anchor */ } }
      if (p.worldPos && projectWorld) {
        const pr = projectWorld(p.worldPos[0], p.worldPos[1], p.worldPos[2]);
        if (pr) { sx = pr[0] + (p.offsetX || 0); sy = pr[1]; }
      }
      const rise = u * 44;
      const cx = Math.max(54, Math.min(W - 54, sx));
      const cy = Math.max(48, Math.min(H - 64, sy - rise));
      const alpha = u < 0.14 ? u / 0.14 : u > 0.72 ? Math.max(0, 1 - (u - 0.72) / 0.28) : 1;
      const sc = u < 0.14 ? 0.8 + 0.3 * (u / 0.14) : 1.0 + 0.1 * Math.max(0, 1 - (u - 0.14) / 0.22);
      p.node.style.opacity = alpha.toFixed(3);
      p.node.style.transform = `translate3d(${Math.round(cx)}px, ${Math.round(cy)}px, 0) translate(-50%, -50%) scale(${sc.toFixed(3)})`;
    }
  }

  return {
    el: layer,
    reticle,
    hitmark,
    frost,
    cancelPill,
    modePill,
    updateReticle,
    hideReticle,
    setArmedBadge,
    setTouchCancel,
    isPointInCancel,
    flashHitmarker,
    spawnScorePop,
    flashGotHit,
    update,
    dispose() {
      if (hitmarkTimer) clearTimeout(hitmarkTimer);
      if (frostTimer) clearTimeout(frostTimer);
      for (const p of activePops) p.node.remove();
      activePops.length = 0;
      hudRoot.classList?.remove?.('is-throw2');
      layer.remove();
    },
  };
}
