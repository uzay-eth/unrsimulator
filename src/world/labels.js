// Building and place names drawn on a 2D canvas overlay (no WebGL draw calls).
//
// Label layout rules:
//  - priority: landmarks > named campus buildings > other places > parking lots; nearer first inside a tier
//  - collision avoidance by greedy placement, and labels never sit on top of the HUD (chips, search, minimap, buttons,
//    joystick, chat): the HUD rectangles are read from the DOM once a second
//  - a label that loses its slot fades out and one that gains a slot fades in; nothing pops
//  - never clipped by the screen edge: a label is shifted back inside the screen, or dropped when its anchor is too far out
//  - fewer and smaller labels at phone width / low quality
//  - with the calm HUD on (issue #105, 1): the place the HUD names under the round map is not named a second time
//    over the building, and the lesser tiers reach less far and are fewer (labelLimits), so far names do not compete
//    with the names over people
// Same signature as before: createLabels(ctx, canvas) -> { setVisible(on), update(camera) }.
import * as THREE from 'three';

// Landmarks, by building / area id (src/landmarks replaces/areaId) and by name. ctx.landmarkIds (array or Set) adds more.
const LANDMARK_REFS = new Set([
  'w354410145', 'w354410223', 'w354410110', 'r3750573', 'w354410128', 'w354410080', 'w354410114', 'w354410094',
  'w354410066', 'w404106339', 'w1430715275', 'w499407239',
]);
const LANDMARK_NAMES = [
  'morrill hall', 'the quad', 'mackay mines', 'mackay school of mines', 'manzanita lake', 'knowledge center', 'student union',
  'mackay stadium', 'lawlor events center', 'fleischmann planetarium', 'pennington student achievement center', 'wiegand fitness',
];
const PARKING = /parking|garage|\blot\b|\bsilver \d|\bblue \d|\byellow \d|\bgreen \d|\bred \d|\bpurple \d/i;

const MAXD = [360, 220, 130, 70];       // max distance per tier
const FADEW = [80, 70, 45, 25];         // distance band over which a label fades out at the end of its range
const MAX_LABELS = { large: 10, small: 5 };
const SMALL_MAXD = [300, 140, 70, 0];
// calm HUD: the landmarks as before; campus buildings, other places and parking lots only when nearer; fewer at once
const CALM_MAXD = [360, 140, 80, 40], CALM_FADEW = [80, 45, 30, 15], CALM_SMALL_MAXD = [300, 110, 60, 0];
const CALM_MAX_LABELS = { large: 6, small: 4 };
/** How far each tier is labelled, over what band it fades at the end of its range, and how many labels at once. Pure. */
export function labelLimits({ calm = false, small = false, quality = 'high' } = {}) {
  if (calm) return { maxD: small ? CALM_SMALL_MAXD : CALM_MAXD, fadeW: CALM_FADEW, maxN: small ? CALM_MAX_LABELS.small : CALM_MAX_LABELS.large };
  return { maxD: small ? SMALL_MAXD : MAXD, fadeW: FADEW, maxN: small ? MAX_LABELS.small : quality === 'medium' ? 8 : MAX_LABELS.large };
}
/** The key a place name is compared by (the same place under two spellings of case or a bracketed note). Pure. */
export const nameKey = (name) => String(name || '').toLowerCase().replace(/\s*\([^)]*\)\s*/g, ' ').trim();
/** DOM selectors of HUD elements that 3D building/place labels must never sit under (#307). */
export const HUD_SEL = [
  '.chip, .chip-btn, .icon-btn, .search, .minimap, .joy-zone, .touch-btn, .touch-btns',
  '.chat, .chat-bar, .chat-panel, .talk-hint, .talk-btn, .hud-hint, .hud-caption, .ctl-hint, .toast, .dlg, .qbar, .tgt',
  '.real-loading-status, .calm-clock, .calm-menu-btn, .calm-place, .calm-fact, .hud-tools, .help-hint',
  '.mmo-bottom, .mmo-scrolls, .mmo-tracker, .mmo-qnote, .mmo-qdone, .mmo-pin-card, .mmo-duel, .mmo-invite, .mmo-land',
  '.snow-carry-row, .snow-throw-btn, .snow-scoop-btn, .snow-pile-hint, .snow-tally-pill',
  '.yr-month, .yr-chip, .yr-chip-hint, .yr-list, .yr-title-card',
  '.onb-tut',
].join(', ');
const SLIDE_LANDMARK = [0, 1, 2, 3, 4, -1]; // landmarks may slide down (then up) out of the way
const SLIDE_NONE = [0];
const FONT = 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
const byScore = (a, b) => a.score - b.score;
const byDraw = (a, b) => a.tier - b.tier || a.a - b.a;

/**
 * Whether a 3D place label should be hidden because an active world event focus (e.g. a boss on The Quad)
 * occupies either the same local area (within `labelHideRadius`, default 25 m) or the foreground sightline
 * directly in front of the label from the camera. Pure, exported for tests.
 */
export function labelBlockedByFocus(it, focus, camX, camZ) {
  if (!it || !focus || !Number.isFinite(focus.x) || !Number.isFinite(focus.z)) return false;
  const hideR = Number.isFinite(focus.labelHideRadius) ? focus.labelHideRadius : 25;
  if (Math.hypot(it.x - focus.x, it.z - focus.z) <= hideR) return true;
  if (!Number.isFinite(camX) || !Number.isFinite(camZ)) return false;
  const fx = focus.x - camX, fz = focus.z - camZ;
  const dF = Math.hypot(fx, fz);
  if (dF < 0.5 || dF > 60) return false;
  const lx = it.x - camX, lz = it.z - camZ;
  const dL = Math.hypot(lx, lz);
  if (dL <= dF - 4 || fx * lx + fz * lz <= 0) return false;
  const cross = Math.abs(fx * lz - fz * lx) / dL;
  return cross <= (Number.isFinite(focus.radius) ? focus.radius : 3.8) + 4.0;
}

export function createLabels(ctx, canvas) {
  const g = canvas.getContext('2d');
  const byId = new Map(ctx.world.buildings.map((b) => [b.id, b]));
  const extra = new Set(ctx.landmarkIds ? [...ctx.landmarkIds] : []);
  const isLandmark = (p) => (p.ref && (LANDMARK_REFS.has(p.ref) || extra.has(p.ref))) || LANDMARK_NAMES.some((n) => p.name.toLowerCase().includes(n));

  // ---- items: one per real place (several OSM names for one building collapse to one label) ----
  const seenRef = new Map(), seenName = new Map(), items = [];
  const byName = new Map(); // every place name (nameKey) -> the one label that stands for it
  const places = [...ctx.world.places].sort((a, b) => a.name.length - b.name.length);
  for (const p of places) {
    const b = p.ref && byId.get(p.ref);
    const key = nameKey(p.name);
    if (seenName.has(key)) continue;
    if (p.ref && seenRef.has(p.ref)) {
      const prev = seenRef.get(p.ref);
      byName.set(key, prev);
      if (b && b.name === p.name && prev.name !== p.name) { prev.name = p.name; prev.w = 0; } // the OSM building name wins
      continue;
    }
    const y = b ? b.top + 2.2 : ctx.heightAt(p.x, p.z) + 3;
    let tier;
    if (isLandmark(p)) tier = 0;
    else if (PARKING.test(p.name) || p.kind === 'parking') tier = 3;
    else if (b && b.campus) tier = 1;
    else tier = 2;
    const it = { name: p.name, x: p.x, y, z: p.z, tier, a: 0, sx: 0, sy: 0, rx: 0, ry: 0, w: 0, h: 0, want: false, last: 0,
      text: '', fs: 0, font: '', fade: 0, score: 0, crx: 0, cry: 0, cfade: 0, dist: 0 };
    items.push(it);
    seenName.set(key, it); byName.set(key, it);
    if (p.ref) seenRef.set(p.ref, it);
  }

  const v = new THREE.Vector3();
  let dpr = 1, W = 0, H = 0, small = false;
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = canvas.clientWidth; H = canvas.clientHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    small = W < 600 || ctx.quality === 'low' && W < 900;
    for (const it of items) it.w = 0;
    reservedAt = -1e9;
  }
  addEventListener('resize', resize);
  ctx.events?.addEventListener('quality', () => { small = W < 600 || ctx.quality === 'low' && W < 900; for (const it of items) it.w = 0; });

  // HUD rectangles labels must stay clear of (read from the DOM, once a second)
  const reserved = []; let nRes = 0, reservedAt = -1e9; // flat x, y, w, h
  let calm = false, underMap = null; // the calm HUD is on; the label of the place it names under the round map
  function readReserved(now) {
    if (now - reservedAt < 1000) return;
    reservedAt = now;
    nRes = 0;
    const root = document.getElementById('ui');
    if (!root) return;
    calm = root.classList.contains('calm');
    const named = calm ? root.querySelector('.calm-place') : null;
    underMap = named && named.getClientRects().length ? byName.get(nameKey(named.textContent)) || null : null;
    for (const el of root.querySelectorAll(HUD_SEL)) {
      if (typeof getComputedStyle === 'function') {
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) continue;
      }
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.height < 8 || r.width * r.height > W * H * 0.45) continue;
      // fixed HUD strips: pad a little so a label never touches a control
      reserved[nRes++] = r.left - 4; reserved[nRes++] = r.top - 4; reserved[nRes++] = r.width + 8; reserved[nRes++] = r.height + 8;
    }
  }
  // any overlap of (x, y, w, h) with a flat rect list, with padding
  function hitAny(list, n, x, y, w, h, pad) {
    for (let i = 0; i < n; i += 4) if (x < list[i] + list[i + 2] + pad && x + w + pad > list[i] && y < list[i + 1] + list[i + 3] + pad && y + h + pad > list[i + 1]) return true;
    return false;
  }
  // per-frame scratch (reused: no arrays or objects built per frame)
  const cand = [], out = [], placed = [], focusRect = [0, 0, 0, 0]; let nPlaced = 0;

  const P = ctx.palette;
  const bg = '#' + new THREE.Color(P.labelBg).getHexString();
  const fg = '#' + new THREE.Color(P.labelText).getHexString();
  const instant = new URLSearchParams(location.search).has('shot'); // screenshots: no fade, final state at once
  let frame = 0, visible = true, lastT = performance.now();

  function fit(it) {
    // label width with ellipsis, cached per breakpoint
    const fs = (small ? 11 : 13) + (it.tier === 0 ? 1 : 0);
    it.font = `${it.tier === 0 ? 700 : 600} ${fs}px ${FONT}`;
    g.font = it.font;
    const maxText = (small ? 190 : 280) + (it.tier === 0 ? 0 : -50);
    let text = it.name;
    if (g.measureText(text).width > maxText) {
      while (text.length > 4 && g.measureText(text + '…').width > maxText) text = text.slice(0, -1);
      text = text.trimEnd() + '…';
    }
    it.text = text; it.fs = fs;
    it.w = Math.ceil(g.measureText(text).width) + 14;
    it.h = small ? 18 : 21;
  }

  return {
    debug: () => ({ small, calm, underMap: underMap ? underMap.name : null, drawn: items.filter((i) => i.a > 0.01).map((i) => ({ n: i.name, tier: i.tier, a: Math.round(i.a * 100) / 100, d: Math.round(i.dist) })),
      reserved: reserved.slice(0, nRes), W, H, items: items.filter((i) => i.tier === 0).map((i) => ({ n: i.name, a: i.a, want: i.want, sx: i.sx, sy: i.sy, w: i.w })) }),
    setVisible(on) { visible = on; if (!on) { g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, canvas.width, canvas.height); } },
    update(camera) {
      if (!visible) return;
      if ((frame++ & 1) === 1) return;
      if (canvas.clientWidth !== W || canvas.clientHeight !== H) resize();
      const now = performance.now();
      const dt = Math.min(0.1, Math.max(0.001, (now - lastT) / 1000)); lastT = now;
      readReserved(now);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);
      g.textAlign = 'center'; g.textBaseline = 'middle';
      const cx = camera.position.x, cz = camera.position.z;
      const { maxD, fadeW, maxN } = labelLimits({ calm, small, quality: ctx.quality });
      const PAD = small ? 6 : 10;

      // per-frame screen box of an active foreground world-event focus (so background labels never draw over it)
      const focus = ctx.eventFocus && Number.isFinite(ctx.eventFocus.x) && Number.isFinite(ctx.eventFocus.z) ? ctx.eventFocus : null;
      let nFocus = 0, focusDist = Infinity;
      if (focus) {
        focusDist = Math.hypot(focus.x - cx, focus.z - cz);
        if (focusDist <= 65) {
          const fr = Number.isFinite(focus.radius) ? focus.radius : 3.8;
          const fh = Number.isFinite(focus.height) ? focus.height : 6.8;
          const fy = Number.isFinite(focus.y) ? focus.y : 0;
          let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, inFront = 0;
          for (const ox of [-fr, fr]) for (const oz of [-fr, fr]) for (const oy of [0, fh]) {
            v.set(focus.x + ox, fy + oy, focus.z + oz).project(camera);
            if (v.z >= -1 && v.z <= 1) {
              const px = (v.x * 0.5 + 0.5) * W, py = (-v.y * 0.5 + 0.5) * H;
              if (px < minX) minX = px;
              if (px > maxX) maxX = px;
              if (py < minY) minY = py;
              if (py > maxY) maxY = py;
              inFront++;
            }
          }
          if (inFront > 0 && maxX > minX && maxY > minY) {
            focusRect[0] = minX - 28; focusRect[1] = minY - 24;
            focusRect[2] = (maxX - minX) + 56; focusRect[3] = (maxY - minY) + 36;
            nFocus = 4;
          }
        }
      }

      // 1. candidates
      cand.length = 0;
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        it.want = false;
        const tierMax = maxD[it.tier];
        if (tierMax === 0 || it === underMap) continue;
        if (focus && labelBlockedByFocus(it, focus, cx, cz)) { it.a = 0; continue; }
        const dx = it.x - cx, dz = it.z - cz;
        if (Math.abs(dx) > tierMax || Math.abs(dz) > tierMax) continue;
        const d = Math.hypot(dx, dz);
        if (d > tierMax) continue;
        it.dist = d;
        v.set(it.x, it.y, it.z).project(camera);
        if (v.z > 1 || v.z < -1) continue;
        const sx = (v.x * 0.5 + 0.5) * W, sy = (-v.y * 0.5 + 0.5) * H;
        if (sx < -80 || sx > W + 80 || sy < -30 || sy > H + 30) continue;
        if (!it.w) fit(it);
        // keep inside the screen: shift back in, drop when the anchor is far outside
        let rx = sx - it.w / 2, ry = sy - it.h / 2;
        const nx = Math.min(Math.max(rx, PAD), W - PAD - it.w), ny = Math.min(Math.max(ry, PAD), H - PAD - it.h);
        if (Math.abs(nx - rx) > it.w * 0.45 || Math.abs(ny - ry) > (it.tier === 0 ? 150 : it.h * 1.2)) continue;
        it.sx = sx; it.sy = sy;
        it.cfade = Math.max(0, Math.min(1, (tierMax - d) / fadeW[it.tier]));
        it.crx = nx; it.cry = ny;
        it.score = it.tier * 1000 + d - (it.a > 0.3 ? 40 : 0);
        cand.push(it);
      }
      cand.sort(byScore);

      // 2. greedy placement: priority order, no overlap, not on the HUD or active foreground event focus
      nPlaced = 0;
      for (let ci = 0; ci < cand.length && nPlaced < maxN * 4; ci++) {
        const it = cand[ci];
        // landmarks may slide down (then up) out of the way of the HUD or another label, others are simply dropped
        const slide = it.tier === 0 ? SLIDE_LANDMARK : SLIDE_NONE;
        for (let si = 0; si < slide.length; si++) {
          const x = it.crx, y = Math.min(Math.max(it.cry + slide[si] * (it.h + 4), PAD), H - PAD - it.h);
          if (hitAny(reserved, nRes, x, y, it.w, it.h, 2)) continue;
          if (nFocus && it.dist > focusDist - 6 && hitAny(focusRect, nFocus, x, y, it.w, it.h, 4)) continue;
          if (hitAny(placed, nPlaced, x, y, it.w, it.h, 4)) continue;
          placed[nPlaced++] = x; placed[nPlaced++] = y; placed[nPlaced++] = it.w; placed[nPlaced++] = it.h;
          it.want = true; it.rx = x; it.ry = y; it.fade = it.cfade;
          break;
        }
        if (nFocus && !it.want && it.dist > focusDist - 6) it.a = 0;
      }
      cand.length = 0;

      // 3. fade and draw (items that lost their slot keep drawing at their last place while they fade out)
      const rIn = instant ? 1 : 1 - Math.exp(-dt * 7), rOut = instant ? 1 : 1 - Math.exp(-dt * 13);
      out.length = 0;
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (it.want) it.a += (Math.min(1, it.fade) - it.a) * rIn;
        else if (it.a > 0.003) it.a = instant ? 0 : it.a - (it.a * rOut + 0.004);
        else { it.a = 0; continue; }
        if (it.a > 0.01) out.push(it);
      }
      out.sort(byDraw);
      for (let i = 0; i < out.length; i++) {
        const it = out[i];
        const a = Math.max(0, Math.min(1, it.a));
        g.font = it.font;
        g.globalAlpha = a * (it.tier === 0 ? 0.88 : it.tier === 1 ? 0.78 : 0.62);
        g.fillStyle = bg;
        g.beginPath(); if (g.roundRect) g.roundRect(it.rx, it.ry, it.w, it.h, it.h / 2); else g.rect(it.rx, it.ry, it.w, it.h); g.fill(); // roundRect: Safari 15.4+
        g.globalAlpha = a * (it.tier >= 2 ? 0.9 : 1);
        g.fillStyle = fg;
        g.fillText(it.text, it.rx + it.w / 2, it.ry + it.h / 2 + 0.5);
      }
      out.length = 0;
      g.globalAlpha = 1;
    },
  };
}
