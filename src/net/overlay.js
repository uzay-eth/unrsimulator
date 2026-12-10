// Names and bubbles on the #net-overlay 2D canvas (fillText only, never HTML). Owner: C1.
// Independent of the online 3D remote layer: offline (net.state 'off') it still draws talkable NPC name tags, the
// local player's emote / phrase bubbles and the own name tag (net.showOwnTag). No sockets, no timers, no listeners.
// Per frame it allocates nothing in the steady state: tags, bubbles and placed boxes come from pools.
import { BANNERS, NO_BANNER } from '../../shared/protocol.js';
import { drawMark, isVerified } from '../ui/social/verified.js';

const NAME_RANGE = 45;          // metres
const NAME_FADE = 18;
const BUBBLE_RANGE = 70;
const PLATE_OCCLUDE_ALPHA = 0.25; // ignore nearly-invisible far plates when fading .help-hint
const AVATAR_HEIGHT = 1.75;
const NPC_TAG_FALLBACK = 2.05;  // ground + avatar height + 0.3: used only when talkables() gives no y
const NPC_COLOR = '#f1dfa4';
const FONT = 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif';

const headH = (mode) => (mode === 'horse' ? 2.75 : mode === 'bike' ? 2.2 : AVATAR_HEIGHT) + 0.3;
const byDist = (x, y) => x.d - y.d;

export function wrapText(text, max) {
  const words = String(text).split(/\s+/); const lines = []; let cur = '';
  for (const w of words) {
    if (!cur) cur = w;
    else if ((cur + ' ' + w).length <= max) cur += ' ' + w;
    else { lines.push(cur); cur = w; }
    if (lines.length >= 3) break;
  }
  if (cur && lines.length < 3) lines.push(cur);
  if (lines.length === 3 && words.join(' ').length > lines.join(' ').length + 3) lines[2] = lines[2].slice(0, Math.max(0, max - 1)) + '…';
  return lines;
}

/** Does a flat placed-box list [x, y, w, h, ...] intersect `rect` ({ left, top, right, bottom }) with `pad` px margin? */
export function rectOverlapsPlaced(placed, nPlaced, rect, pad = 6) {
  if (!rect || nPlaced <= 0) return false;
  const l = rect.left - pad, t = rect.top - pad, r = rect.right + pad, b = rect.bottom + pad;
  if (r <= l || b <= t) return false;
  for (let i = 0; i < nPlaced; i += 4) {
    if (l < placed[i] + placed[i + 2] && r > placed[i] && t < placed[i + 1] + placed[i + 3] && b > placed[i + 1]) return true;
  }
  return false;
}

/**
 * A talkable may limit its own name tag: `tagRange: [phone, desktop]` in metres. Returns the tag's strength at
 * distance `d`: 1 for an entry without the field, 0 beyond the range, falling over the last quarter of it.
 */
export function tagRangeFade(n, d, small) {
  const r = n && n.tagRange;
  if (!r) return 1;
  const max = Number(small ? r[0] : r[1]);
  if (!(max > 0)) return 1;
  if (!(d < max)) return 0;
  return Math.min(1, (max - d) / (max * 0.25));
}

/** The distance a talkable's tag is ordered by: `tagPriority` (src/campusguide: Sage) sorts it first, so the few tags
 *  a phone keeps never drop it. Only the order changes; its strength still follows the real distance. */
export function tagOrderDist(n, d) { return n && n.tagPriority === true ? Math.min(d, 0.5) : d; }

/** The cap of a talkable's tag group (`tagGroup`, `tagGroupMax: [phone, desktop]`), or 0 when it has none. */
export function tagGroupCap(n, small) {
  if (!n || n.tagGroup == null) return 0;
  const m = n.tagGroupMax, cap = Number(Array.isArray(m) ? (small ? m[0] : m[1]) : m);
  return cap >= 0 && Number.isFinite(cap) ? Math.floor(cap) : 0;
}

/**
 * `tags` is sorted nearest first; each may carry `group` and `groupCap`. Of one group only the nearest `groupCap`
 * stay; the rest are removed in place (order kept). `counts` is a Map the caller may reuse. Returns the new length.
 */
export function dropGroupOverflow(tags, counts = new Map()) {
  counts.clear();
  let w = 0;
  for (let i = 0; i < tags.length; i++) {
    const t = tags[i];
    if (t.group != null && t.groupCap >= 0) {
      const c = counts.get(t.group) || 0;
      if (c >= t.groupCap) continue;
      counts.set(t.group, c + 1);
    }
    tags[w++] = t;
  }
  tags.length = w;
  return w;
}

export function createOverlay(ctx, link, net) {
  const canvas = typeof document !== 'undefined' ? document.getElementById('net-overlay') : null;
  const g = canvas && canvas.getContext ? canvas.getContext('2d') : null;
  if (!g) return null;
  const THREE = ctx.THREE;
  let dpr = 1, W = 0, H = 0, drewLast = false;
  let helpEl = null, helpHiddenByPlate = false, helpBoxAt = -1e9, hasHelpBox = false;
  const helpBox = { left: 0, top: 0, right: 0, bottom: 0 };
  function clearHelpOcclusion() {
    if (helpEl && helpHiddenByPlate) helpEl.classList.remove('is-plate-under');
    helpHiddenByPlate = false;
  }
  function syncHelpHint(nowMs) {
    if (typeof document === 'undefined' || !document.querySelector) return;
    if (!helpEl || helpEl.isConnected === false) {
      helpEl = document.querySelector('.help-hint');
      helpHiddenByPlate = Boolean(helpEl?.classList?.contains('is-plate-under'));
      hasHelpBox = false;
    }
    if (!helpEl) return;
    if (helpEl.hidden || !helpEl.classList.contains('show')) {
      clearHelpOcclusion();
      hasHelpBox = false;
      return;
    }
    if (nOcc <= 0) {
      clearHelpOcclusion();
      return;
    }
    if (!hasHelpBox || nowMs - helpBoxAt > 120) {
      const r = helpEl.getBoundingClientRect?.();
      if (r && r.width > 0 && r.height > 0) {
        helpBox.left = r.left; helpBox.top = r.top; helpBox.right = r.right; helpBox.bottom = r.bottom;
        hasHelpBox = true;
      } else {
        hasHelpBox = false;
      }
      helpBoxAt = nowMs;
    }
    const under = hasHelpBox && rectOverlapsPlaced(occ, nOcc, helpBox, 6);
    if (under !== helpHiddenByPlate) {
      helpEl.classList.toggle('is-plate-under', under);
      helpHiddenByPlate = under;
    }
  }
  function resize() {
    dpr = Math.min((typeof window !== 'undefined' && window.devicePixelRatio) || 1, 2);
    W = canvas.clientWidth; H = canvas.clientHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    hasHelpBox = false;
  }
  resize();
  const P = ctx.palette || {};
  const hex = (n, d) => '#' + new THREE.Color(n ?? d).getHexString();
  const nameBg = hex(P.labelBg, 0x0b1e33), nameFg = hex(P.labelText, 0xffffff);
  const bannerCss = BANNERS.map((b) => hex(b.color, 0xffffff));
  const tagColor = (look) => (look && Number.isInteger(look.banner) && look.banner !== NO_BANNER && bannerCss[look.banner]) || '#ffffff';

  // ---- pools ----
  const tagPool = [], bubPool = [], tags = [], bubbles = [];
  let nTag = 0, nBub = 0;
  const placed = []; let nPlaced = 0; // flat x, y, w, h
  const occ = []; let nOcc = 0;       // flat x, y, w, h for visibly readable plates/bubbles (alpha >= PLATE_OCCLUDE_ALPHA)
  function newTag() { let t = tagPool[nTag]; if (!t) { t = { sx: 0, sy: 0, d: 0, text: '', color: '', a: 1, kept: false, badge: null, kind: 'plain', accent: '#ffffff', verified: false, group: null, groupCap: -1 }; tagPool[nTag] = t; } t.group = null; t.groupCap = -1; nTag++; tags.push(t); return t; }
  const groupCounts = new Map();
  function newBub() { let b = bubPool[nBub]; if (!b) { b = { sx: 0, sy: 0, b: null, d: 0, lift: 0, tag: null }; bubPool[nBub] = b; } nBub++; bubbles.push(b); return b; }
  function place(x, y, w, h, alpha = 1) {
    placed[nPlaced++] = x; placed[nPlaced++] = y; placed[nPlaced++] = w; placed[nPlaced++] = h;
    if (alpha >= PLATE_OCCLUDE_ALPHA) { occ[nOcc++] = x; occ[nOcc++] = y; occ[nOcc++] = w; occ[nOcc++] = h; }
  }
  function hit(x, y, w, h) {
    for (let i = 0; i < nPlaced; i += 4) if (x < placed[i] + placed[i + 2] && x + w > placed[i] && y < placed[i + 1] + placed[i + 3] && y + h > placed[i + 1]) return true;
    return false;
  }
  // tag strings are cached per source object so a steady frame builds no strings
  const tagCache = new WeakMap();
  function tagText(src, name, level) {
    let c = tagCache.get(src);
    if (!c) { c = { name: null, level: null, text: '' }; tagCache.set(src, c); }
    if (c.name !== name || c.level !== level) { c.name = name; c.level = level; c.text = level > 0 ? `Lv ${level} ${name}` : name; }
    return c.text;
  }
  const plateCache = new WeakMap();
  function applyPlate(tag, src, name, level, role, academic, kind, fmtPlate) {
    const dept = academic?.dept ?? academic?.department ?? null;
    const sim = academic?.sim === true;
    let c = plateCache.get(src);
    if (!c) { c = { name: null, level: null, role: null, dept: undefined, sim: null, kind: null, plate: null }; plateCache.set(src, c); }
    if (c.name !== name || c.level !== level || c.role !== role || c.dept !== dept || c.sim !== sim || c.kind !== kind) {
      c.name = name; c.level = level; c.role = role; c.dept = dept; c.sim = sim; c.kind = kind;
      c.plate = fmtPlate({ name, level, role, academic, kind });
    }
    const pl = c.plate;
    tag.text = pl.text;
    tag.badge = pl.badge;
    tag.kind = pl.kind;
    tag.accent = pl.accent;
    tag.color = pl.kind === 'staff' ? '#f7e6ad' : '#f8fafc'; // every student, real or simulated, in the same colour
  }
  const selfKey = {};
  const linesCache = new WeakMap(); // bubble object -> { max, lines }
  function linesOf(b, max) {
    let c = linesCache.get(b);
    if (!c || c.max !== max) { c = { max, lines: wrapText(b.text, max) }; linesCache.set(b, c); }
    return c.lines;
  }

  const v3 = new THREE.Vector3();
  let cam = null;
  // projects into scr; false when behind the camera or far off screen
  const scr = { x: 0, y: 0 };
  function project(x, y, z) {
    v3.set(x, y, z).project(cam);
    if (v3.z > 1 || v3.z < -1) return false;
    scr.x = (v3.x * 0.5 + 0.5) * W; scr.y = (-v3.y * 0.5 + 0.5) * H;
    return scr.x > -80 && scr.x < W + 80 && scr.y > -40 && scr.y < H + 40;
  }
  function rrect(x, y, w, h, r) { g.beginPath(); if (g.roundRect) g.roundRect(x, y, w, h, r); else g.rect(x, y, w, h); }
  let fsNow = 0, fontB = '', fontI = '', fontBadge = '';

  /** nameOrder: remote players with full avatars (each with dist2 from the camera), nearest first; may be empty */
  function draw(camera, nowMs, nameOrder) {
    if (canvas.clientWidth !== W || canvas.clientHeight !== H) resize();
    tags.length = 0; bubbles.length = 0; nTag = 0; nBub = 0; nPlaced = 0; nOcc = 0;
    const selfB = link.self.bubble && link.self.bubble.until > nowMs ? link.self.bubble : null;
    const showOwn = !!net?.showOwnTag;
    const npcs = ctx.npcs?.talkables?.() || null;
    const petTagList = typeof net?.petTags === 'function' ? net.petTags() : null;
    const nNames = nameOrder ? nameOrder.length : 0;
    if (!nNames && !selfB && !showOwn && !(npcs && npcs.length) && !(petTagList && petTagList.length) && !drewLast) {
      if (helpHiddenByPlate) clearHelpOcclusion();
      return; // nothing to draw, nothing to clear
    }
    cam = camera;
    camera.updateMatrixWorld();
    const small = W < 600;
    const maxNames = small ? 5 : 10;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const cx = camera.position.x, cz = camera.position.z;
    let any = false;

    const me = (selfB || showOwn) ? ctx.getPlayer?.() : null;
    const fmtPlate = typeof net?.formatPlate === 'function' ? net.formatPlate : null;
    if (me && project(me.x, me.y + headH(me.mode), me.z)) {
      let tag = null;
      if (showOwn) {
        tag = newTag(); tag.sx = scr.x; tag.sy = scr.y; tag.d = 0; tag.a = 1;
        tag.verified = isVerified(net?.auth?.account); // UNR verified (server-decided, VITE_VERIFIED)
        if (fmtPlate) {
          applyPlate(tag, selfKey, net.name || 'You', net.selfAcademic?.level ?? link.level, null, net.selfAcademic, 'player', fmtPlate);
        } else {
          tag.kind = 'plain'; tag.badge = null;
          tag.text = tagText(selfKey, net.name || 'You', link.level); tag.color = tagColor(net.ownLook?.());
        }
      }
      if (selfB) { const b = newBub(); b.sx = scr.x; b.sy = scr.y; b.b = selfB; b.d = 0; b.lift = showOwn ? 24 : 0; b.tag = tag; }
    }
    for (let i = 0; i < nNames; i++) {
      const p = nameOrder[i];
      const d = Math.sqrt(p.dist2);
      const bub = p.bubble && p.bubble.until > nowMs && d < BUBBLE_RANGE ? p.bubble : null;
      if (!bub && d > NAME_RANGE) continue;
      if (!project(p.x, p.y + headH(p.mode), p.z)) continue;
      let tag = null;
      if (d <= NAME_RANGE) {
        tag = newTag(); tag.sx = scr.x; tag.sy = scr.y; tag.d = d;
        tag.verified = isVerified(p);
        if (fmtPlate) {
          applyPlate(tag, p, p.name || '…', p.level, null, p.academic || null, 'player', fmtPlate);
        } else {
          tag.kind = 'plain'; tag.badge = null;
          tag.text = tagText(p, p.name || '…', p.level); tag.color = tagColor(p.look);
        }
        tag.a = Math.max(0, Math.min(1, (NAME_RANGE - d) / NAME_FADE));
      }
      if (bub) { const b = newBub(); b.sx = scr.x; b.sy = scr.y; b.b = bub; b.d = d; b.lift = tag ? 24 : 0; b.tag = tag; }
    }
    if (npcs) {
      for (let i = 0; i < npcs.length; i++) {
        const n = npcs[i];
        const dx = n.x - cx, dz = n.z - cz, d = Math.hypot(dx, dz);
        if (d > NAME_RANGE) continue;
        const fade = tagRangeFade(n, d, small); // people who stand close together limit their own tags
        if (fade <= 0) continue;
        // talkables() gives y at tag height already (ground + avatar height + 0.4): never raise it again
        const y = Number.isFinite(n.y) ? n.y : (ctx.heightAt?.(n.x, n.z) ?? 0) + NPC_TAG_FALLBACK;
        if (!project(n.x, y, n.z)) continue;
        const tag = newTag(); tag.sx = scr.x; tag.sy = scr.y; tag.d = tagOrderDist(n, d); tag.verified = false;
        if (fmtPlate) {
          applyPlate(tag, n, n.name || '', n.level, n.role || '', null, 'npc', fmtPlate);
        } else {
          tag.kind = 'plain'; tag.badge = null;
          tag.text = tagText(n, n.name || '', n.level); tag.color = NPC_COLOR;
        }
        tag.a = Math.max(0, Math.min(1, (NAME_RANGE - d) / NAME_FADE)) * fade;
        if (n.tagGroup != null) { tag.group = n.tagGroup; tag.groupCap = tagGroupCap(n, small); }
      }
    }
    tags.sort(byDist);
    dropGroupOverflow(tags, groupCounts);
    for (let i = 0; i < tags.length; i++) tags[i].kept = i < maxNames;
    if (tags.length > maxNames) tags.length = maxNames;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    const fs = small ? 11 : 13;
    if (fs !== fsNow) { fsNow = fs; fontB = `600 ${fs}px ${FONT}`; fontI = `italic 600 ${fs}px ${FONT}`; fontBadge = `700 ${small ? 8 : 9}px ${FONT}`; }

    // bubbles first (they matter more than names)
    for (let i = 0; i < bubbles.length; i++) {
      const { sx, sy, b, d, lift, tag } = bubbles[i];
      const left = b.until - nowMs;
      const a = Math.min(1, left / 500) * (d > 40 ? Math.max(0, (BUBBLE_RANGE - d) / 30) : 1);
      if (a <= 0) continue;
      const lf = tag && !tag.kept ? 0 : lift; // the name was dropped (too many): no gap needed
      const emote = b.kind === 'emote';
      g.font = emote ? fontI : fontB;
      const lines = linesOf(b, small ? 20 : 26);
      const lh = fs + 3;
      let tw = 0; for (let k = 0; k < lines.length; k++) tw = Math.max(tw, g.measureText(lines[k]).width);
      const w = tw + 16, h = lines.length * lh + 8;
      let x = sx - w / 2, y = sy - lf - h - 8;
      x = Math.max(4, Math.min(W - w - 4, x)); y = Math.max(4, Math.min(H - h - 4, y));
      g.globalAlpha = a * (emote ? 0.8 : 0.95);
      g.fillStyle = emote ? nameBg : '#ffffff';
      rrect(x, y, w, h, 9); g.fill();
      if (!emote && sy - lf - 8 > y + h - 1) { // small tail towards the speaker
        const tx = Math.max(x + 8, Math.min(x + w - 8, sx));
        g.beginPath(); g.moveTo(tx - 5, y + h - 0.5); g.lineTo(tx + 5, y + h - 0.5); g.lineTo(tx, y + h + 6); g.closePath(); g.fill();
      }
      g.fillStyle = emote ? nameFg : '#10202f';
      for (let k = 0; k < lines.length; k++) g.fillText(lines[k], x + w / 2, y + 4 + lh * (k + 0.5) + 0.5);
      place(x, y, w, h, a);
      any = true;
    }
    // name tags: "Lv 12 Maya Robinson", text coloured by banner (white without one), pale gold for talkable NPCs.
    // With YEAR_LABELS on: every student — real or simulated — shows the same short college/dept tag + accent dot
    // in the same colours; campus staff (Hector, Clara, etc.) show their role in warm gold.
    g.font = fontB;
    const th = fmtPlate ? (small ? 19 : 22) : (small ? 17 : 20);
    for (let i = 0; i < tags.length; i++) {
      const n = tags[i];
      if (n.a <= 0) continue;
      const markR = n.verified ? (small ? 5 : 6) : 0, markW = markR ? markR * 2 + 4 : 0; // UNR verified check
      if (!fmtPlate || n.kind === 'plain') {
        const tw = g.measureText(n.text).width + 12 + markW;
        const rx = Math.max(3, Math.min(W - tw - 3, n.sx - tw / 2)), ry = Math.max(3, Math.min(H - th - 3, n.sy - th));
        if (hit(rx, ry, tw, th)) continue;
        place(rx, ry, tw, th, n.a);
        g.globalAlpha = n.a * 0.78; g.fillStyle = nameBg; rrect(rx, ry, tw, th, th / 2); g.fill();
        g.globalAlpha = n.a; g.fillStyle = n.color; g.fillText(n.text, rx + (tw - markW) / 2, ry + th / 2 + 0.5);
        if (markR) drawMark(g, rx + tw - 6 - markR, ry + th / 2, markR);
        any = true;
        continue;
      }
      g.font = fontB;
      const textW = g.measureText(n.text).width;
      const dotSpace = small ? 10 : 12;
      let badgeW = 0;
      if (n.badge) {
        g.font = fontBadge;
        badgeW = g.measureText(n.badge).width + (small ? 12 : 14);
        g.font = fontB;
      }
      const tw = Math.ceil(textW + dotSpace + badgeW + markW + (small ? 14 : 16));
      const rx = Math.max(3, Math.min(W - tw - 3, n.sx - tw / 2));
      const ry = Math.max(3, Math.min(H - th - 3, n.sy - th));
      if (hit(rx, ry, tw, th)) continue;
      place(rx, ry, tw, th, n.a);
      const isStaff = n.kind === 'staff';
      g.globalAlpha = n.a * 0.88;
      g.fillStyle = isStaff ? '#261c0c' : '#0a1626';
      rrect(rx, ry, tw, th, th / 2); g.fill();
      g.globalAlpha = n.a * (isStaff ? 0.62 : 0.28);
      g.strokeStyle = isStaff ? '#f1dfa4' : '#ffffff';
      g.lineWidth = 1;
      rrect(rx + 0.5, ry + 0.5, tw - 1, th - 1, (th - 1) / 2); g.stroke();
      // Left college / staff accent dot
      const dotX = rx + (small ? 9 : 10);
      const cy = ry + th / 2;
      g.globalAlpha = n.a;
      g.fillStyle = n.accent || '#ffffff';
      g.beginPath(); g.arc(dotX, cy, small ? 2.8 : 3.2, 0, Math.PI * 2); g.fill();
      // Main label text
      g.textAlign = 'left';
      g.fillStyle = n.color;
      g.fillText(n.text, dotX + (small ? 6 : 7), cy + 0.5);
      if (markR) { drawMark(g, dotX + (small ? 6 : 7) + textW + 3 + markR, cy, markR); g.fillStyle = n.color; }
      // Right badge pill (only set for non-student marks; a simulated student never gets one)
      if (n.badge) {
        const bh = small ? 12 : 14;
        const bw = badgeW - 4;
        const bx = rx + tw - bw - (small ? 5 : 6);
        const by = cy - bh / 2;
        g.globalAlpha = n.a * 0.30;
        g.fillStyle = '#94b3d6';
        rrect(bx, by, bw, bh, bh / 2); g.fill();
        g.globalAlpha = n.a;
        g.font = fontBadge;
        g.textAlign = 'center';
        g.fillStyle = '#cde0f5';
        g.fillText(n.badge, bx + bw / 2, cy + 0.5);
        g.font = fontB;
      }
      g.textAlign = 'center';
      any = true;
    }
    // Companion pet tags: drawn after player and NPC plates so they never cover student or staff names.
    if (petTagList && petTagList.length) {
      const pfs = small ? 9.5 : 11;
      const pth = small ? 14 : 16;
      const maxPetTags = small ? 3 : 6;
      g.font = `600 ${pfs}px ${FONT}`;
      g.textAlign = 'center';
      let drawnPets = 0;
      for (let i = 0; i < petTagList.length && drawnPets < maxPetTags; i++) {
        const pt = petTagList[i];
        if (!pt || !pt.text) continue;
        const d2 = Number(pt.d2) || 0;
        if (d2 > 22 * 22) continue;
        if (!project(pt.x, pt.y, pt.z)) continue;
        const d = Math.sqrt(d2);
        const alpha = pt.own ? 0.92 : Math.max(0, Math.min(0.88, (22 - d) / 7));
        if (alpha <= 0.05) continue;
        const tw = Math.ceil(g.measureText(pt.text).width + (small ? 10 : 14));
        const rx = Math.max(3, Math.min(W - tw - 3, scr.x - tw / 2));
        const ry = Math.max(3, Math.min(H - pth - 3, scr.y - pth));
        if (hit(rx, ry, tw, pth)) continue;
        place(rx, ry, tw, pth, alpha);
        g.globalAlpha = alpha * 0.72;
        g.fillStyle = '#0c1b2c';
        rrect(rx, ry, tw, pth, pth / 2); g.fill();
        g.globalAlpha = alpha * 0.34;
        g.strokeStyle = pt.own ? '#b8d7f6' : '#8fb0d4';
        g.lineWidth = 1;
        rrect(rx + 0.5, ry + 0.5, tw - 1, pth - 1, (pth - 1) / 2); g.stroke();
        g.globalAlpha = alpha;
        g.fillStyle = pt.own ? '#e8f3ff' : '#d2e4f6';
        g.fillText(pt.text, rx + tw / 2, ry + pth / 2 + 0.5);
        drawnPets++;
        any = true;
      }
    }
    g.globalAlpha = 1;
    drewLast = any;
    syncHelpHint(nowMs);
  }

  function clear() { g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, canvas.width, canvas.height); drewLast = false; clearHelpOcclusion(); hasHelpBox = false; }
  return { draw, clear, dispose: clear };
}
