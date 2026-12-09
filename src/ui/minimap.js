// Round minimap: the world is drawn once into an offscreen canvas, then translated/rotated around the player each frame.
import { h, storageGet, storageSet } from './util.js';
import { ICONS } from './icons.js';
import { drawMap, drawMinimapQuest, drawMinimapGolem, LAND, OUTSIDE } from './mapdraw.js';
import { remotePlayers, playersSig } from './netutil.js';

const KEY = 'unr-sim-minimap-v1';

export function createMinimap(api, model, { onOpen }) {
  const wrap = h('div', 'minimap');
  wrap.setAttribute('role', 'button'); wrap.setAttribute('aria-label', 'Open map'); wrap.tabIndex = -1;
  const canvas = h('canvas', 'minimap-canvas');
  const north = h('div', 'minimap-n', 'N');
  const rot = h('button', 'minimap-rot'); rot.type = 'button'; rot.innerHTML = ICONS.compass;
  // the pulse around the next quest step: an element animated by the style sheet, so the canvas is still redrawn only
  // when something moved (it is placed where drawMinimapQuest drew the star or the edge arrow)
  const pulse = h('i', 'minimap-pulse'); pulse.hidden = true; pulse.setAttribute('aria-hidden', 'true');
  pulse.append(h('i', 'minimap-pulse-ring'));
  const golemPulse = h('i', 'minimap-pulse minimap-golem-pulse'); golemPulse.hidden = true; golemPulse.setAttribute('aria-hidden', 'true');
  golemPulse.append(h('i', 'minimap-pulse-ring'));
  wrap.append(canvas, pulse, golemPulse, north, rot);
  const g = canvas.getContext('2d');

  let headingUp = storageGet(KEY) !== 'north';
  let base = null, mpp = 1, S = 0, dpr = 1, radius = 220, lastX = NaN, lastZ = NaN, lastH = NaN, lastR = NaN, lastS = 0, lastSig = 0, lastOthers = 0, lastGuide = '', lastMm = '', lastGolem = '', lastDraw = -1e9;
  let coneGrad = null, coneS = 0;
  const minDrawInterval = api.isMobile ? 50 : 33;
  const b = model.bounds;

  function syncRot() {
    rot.setAttribute('aria-pressed', String(headingUp));
    rot.title = headingUp ? 'Heading up (tap for north up)' : 'North up (tap for heading up)';
  }
  syncRot();

  function build() {
    if (base) return;
    const maxDim = api.isMobile ? 1536 : 2048;
    const W = b.maxX - b.minX, H = b.maxZ - b.minZ;
    mpp = Math.min(maxDim / W, maxDim / H, 1);
    const c = document.createElement('canvas');
    c.width = Math.max(2, Math.ceil(W * mpp)); c.height = Math.max(2, Math.ceil(H * mpp));
    const x = c.getContext('2d');
    x.fillStyle = LAND; x.fillRect(0, 0, c.width, c.height);
    x.scale(mpp, mpp); x.translate(-b.minX, -b.minZ);
    drawMap(x, model, { pxPerM: mpp });
    base = c;
  }

  function resize() {
    const s = wrap.clientWidth;
    if (!s) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    S = s;
    canvas.width = Math.round(S * dpr); canvas.height = Math.round(S * dpr);
    lastX = NaN; // canvas was cleared: force a redraw
  }
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(resize).observe(wrap);

  rot.addEventListener('click', (e) => { e.stopPropagation(); headingUp = !headingUp; storageSet(KEY, headingUp ? 'heading' : 'north'); syncRot(); rot.blur(); lastX = NaN; });
  rot.addEventListener('pointerdown', (e) => e.stopPropagation());
  wrap.addEventListener('click', () => { onOpen(); });

  function update(dt) {
    if (!S) resize();
    if (!S) return;
    const p = api.getPlayer();
    if (!p) return;
    if (!base) build();
    const target = p.mode === 'bike' ? 330 : 220;
    radius += (target - radius) * Math.min(1, dt * 2.5);

    // other players: redraw when they moved (at most ~12 times a second), or when the last one left
    const others = remotePlayers(api);
    const sig = playersSig(others);
    const now = performance.now();
    const othersChanged = sig !== lastSig && now - lastOthers > 80;

    // nothing moved, or within throttle window for smooth steady walking: keep the last frame
    const guideSig = api.questGuide?.sig?.() || '';
    const mmSig = api.minimapMarkers?.sig?.() || ''; // professor errand markers (absent = no-op)
    const golemSig = api.golemMarker?.sig?.() || '';
    const forced = Number.isNaN(lastX) || S !== lastS || guideSig !== lastGuide || mmSig !== lastMm || golemSig !== lastGolem;
    if (!forced && !othersChanged && p.x === lastX && p.z === lastZ && p.heading === lastH && Math.abs(radius - lastR) < 0.01) return;
    if (!forced && now - lastDraw < minDrawInterval) return;
    lastDraw = now;
    lastX = p.x; lastZ = p.z; lastH = p.heading; lastR = radius; lastS = S;
    lastSig = sig; lastGuide = guideSig; lastMm = mmSig; lastGolem = golemSig; if (othersChanged) lastOthers = now;
    const theta = headingUp ? -Math.PI / 2 + p.heading : 0;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = OUTSIDE; g.fillRect(0, 0, S, S);
    const k = S / (2 * radius * mpp);
    g.save();
    g.translate(S / 2, S / 2); g.rotate(theta); g.scale(k, k);
    g.translate(-(p.x - b.minX) * mpp, -(p.z - b.minZ) * mpp);
    g.imageSmoothingQuality = 'medium';
    g.drawImage(base, 0, 0);
    if (others) { // small amber dots (the player's blue arrow stays distinct), constant size on screen
      const r = (S / 60) / k, ring = 1.4 / k, lim = radius * 1.12;
      g.lineWidth = ring; g.strokeStyle = '#ffffff'; g.fillStyle = '#ff9f1c';
      for (const q of others.values()) {
        const dx = q.x - p.x, dz = q.z - p.z;
        if (!(dx * dx + dz * dz < lim * lim)) continue; // also skips NaN
        g.beginPath(); g.arc((q.x - b.minX) * mpp, (q.z - b.minZ) * mpp, r, 0, 6.2832); g.fill(); g.stroke();
      }
    }
    g.restore();

    // player: view cone + arrow. Facing on screen = (-p.heading + theta) from +x; the arrow base points up.
    const a = (-p.heading + theta) + Math.PI / 2;
    g.save();
    g.translate(S / 2, S / 2); g.rotate(a);
    if (!coneGrad || coneS !== S) {
      coneS = S;
      coneGrad = g.createRadialGradient(0, 0, 2, 0, 0, S * 0.3);
      coneGrad.addColorStop(0, 'rgba(27,111,208,.42)'); coneGrad.addColorStop(1, 'rgba(27,111,208,0)');
    }
    g.fillStyle = coneGrad; g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, S * 0.3, -Math.PI / 2 - 0.5, -Math.PI / 2 + 0.5); g.closePath(); g.fill();
    const u = S / 180; // scale arrow with the minimap size
    g.beginPath(); g.moveTo(0, -9 * u); g.lineTo(6.5 * u, 7 * u); g.lineTo(0, 3.2 * u); g.lineTo(-6.5 * u, 7 * u); g.closePath();
    g.fillStyle = '#1b6fd0'; g.fill();
    g.lineWidth = 2; g.strokeStyle = '#fff'; g.stroke();
    g.restore();

    // professor errand markers (api.minimapMarkers, read live; nothing is drawn when there is no provider):
    // a crisp badge inside the minimap circle, or a tiny subtle pip clamped to the edge ring when the professor is
    // outside the circle's reach, so they can be spotted across campus without cluttering the map
    const mm = api.minimapMarkers?.list?.() || null;
    if (mm && mm.length) {
      g.save(); // the badges set globalAlpha/textAlign/textBaseline/font: never leak them into the later draws
      const sc = S / (2 * radius);
      const rim = S / 2 - 11;
      const edgeR = S / 2 - 13;
      const cos = Math.cos(theta), sin = Math.sin(theta);
      for (const m of mm) {
        if (!m || !Number.isFinite(m.x) || !Number.isFinite(m.z)) continue;
        const dx = (m.x - p.x) * sc, dz = (m.z - p.z) * sc;
        const rx = dx * cos - dz * sin, ry = dx * sin + dz * cos;
        const d = Math.hypot(rx, ry) || 1e-6;
        const edge = d > rim;
        // off-circle done/progress professors are skipped: only actionable ones (priority >= 2) get an edge pip
        if (edge && !(m.priority >= 2)) continue;
        const ex = S / 2 + (edge ? (rx / d) * edgeR : rx);
        const ey = S / 2 + (edge ? (ry / d) * edgeR : ry);
        const r = edge ? 3.6 : Math.max(6.5, S / 24);
        g.globalAlpha = edge ? 0.85 : 1;
        g.beginPath(); g.arc(ex, ey, r, 0, 6.2832);
        g.fillStyle = m.color || '#ffc94d'; g.fill();
        g.lineWidth = 1.6; g.strokeStyle = 'rgba(20,16,8,.85)'; g.stroke();
        const glyph = m.glyph === 'p' ? '?' : (m.glyph === 'b' ? '' : (m.glyph || '!'));
        if (glyph && !edge) { // no 8px glyph jammed inside a 3.6px edge dot: the pip stays clean
          g.fillStyle = '#1d1408';
          g.strokeStyle = '#1d1408';
          if (glyph === 'cam') {
            const s = r * 0.62;
            g.fillRect(ex - s, ey - s * 0.55, s * 2, s * 1.3);
            g.fillStyle = m.color || '#5ca7ff';
            g.beginPath(); g.arc(ex, ey + s * 0.1, s * 0.36, 0, 6.2832); g.fill();
          } else if (glyph === 'claw' || glyph === 'food' || glyph === 'music') {
            const ch = glyph === 'claw' ? '★' : (glyph === 'food' ? '☕' : '♪');
            g.font = `800 ${Math.max(8, Math.round(r * 1.25))}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
            g.textAlign = 'center'; g.textBaseline = 'middle';
            g.fillText(ch, ex, ey + 0.5);
          } else {
            g.font = `800 ${Math.max(8, Math.round(r * 1.3))}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
            g.textAlign = 'center'; g.textBaseline = 'middle';
            g.fillText(glyph, ex, ey + 0.5);
          }
        }
        g.globalAlpha = 1;
      }
      g.restore();
    }

    // quest destination marker or rim edge arrow
    const guide = api.questGuide?.get?.() || null;
    const at = guide ? drawMinimapQuest(g, guide, { S, p, radius, theta }) : null;
    // an area the player stands in has no single spot to pulse at
    const pulseOn = !!at && !(guide.kind === 'area' && !at.edge);
    if (pulseOn) pulse.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px)`;
    if (pulse.hidden === pulseOn) pulse.hidden = !pulseOn;
    const pin = pulseOn && !!guide.isPin;
    if (pulse.classList.contains('is-pin') !== pin) pulse.classList.toggle('is-pin', pin);
    // a smaller ring around an arrow on the rim, so it does not run into the N chip or the compass button next to it
    const edge = pulseOn && !!at.edge;
    if (pulse.classList.contains('is-edge') !== edge) pulse.classList.toggle('is-edge', edge);

    // world-event Snow Golem marker (independent of quest guide)
    const gMark = api.golemMarker?.get?.() || null;
    const gAt = gMark ? drawMinimapGolem(g, gMark, { S, p, radius, theta }) : null;
    const gPulseOn = !!gAt;
    if (gPulseOn) golemPulse.style.transform = `translate(${gAt.x.toFixed(1)}px, ${gAt.y.toFixed(1)}px)`;
    if (golemPulse.hidden === gPulseOn) golemPulse.hidden = !gPulseOn;
    const gEdge = gPulseOn && !!gAt.edge;
    if (golemPulse.classList.contains('is-edge') !== gEdge) golemPulse.classList.toggle('is-edge', gEdge);

    // N marker on the rim
    const ang = -Math.PI / 2 + theta, r = S / 2 - 12;
    north.style.transform = `translate(${(S / 2 + Math.cos(ang) * r - 9).toFixed(1)}px, ${(S / 2 + Math.sin(ang) * r - 9).toFixed(1)}px)`;
  }

  return { el: wrap, update, build };
}
