// Quad Photo Booth (docs/designs/quad-attractions.md §3.1):
// Free, 100% client-side keepsake photo booth on the Quad.
// - Step in, pick one of 3 frames (Reno Arch 'Biggest Little City', UNR Blue & Silver, Sierra Winter).
// - Up to 4 nearby players (local + up to 3 nearest live remotes within 5.5 m) pose with emotes.
// - Synchronous WebGL render copied to 2D canvas (no preserveDrawingBuffer needed), composited with
//   chosen frame + game URL ('unrsimulator.com'), encoded strictly as image/png.
// - Zero server upload or storage: stays on the device until Save PNG or native Web Share.
import { PHOTO_EMOTES, PHOTO_FRAMES, PHOTO_FRAME_RADIUS_M, PHOTO_MAX_PLAYERS } from '../../shared/quadfun.js';
import { EMOTE_LABELS } from '../../shared/protocol.js';

export const PHOTO_SITE = 'unrsimulator.com';
const MAX_EDGE = 1600;

const UA = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
const WEBKIT = /iPhone|iPad|iPod/.test(UA)
  || (/Macintosh/.test(UA) && (navigator?.maxTouchPoints || 0) > 1)
  || (/Safari\//.test(UA) && !/Chrome|Chromium|Android|Edg\//.test(UA));

function mk(doc, tag, cls, text) {
  const e = doc.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

export function photoFileName(frameId = 'reno-arch', now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const slug = String(frameId || 'booth').replace(/[^a-z0-9-]+/gi, '-').toLowerCase();
  return `unr-quad-${slug}-${stamp}.png`;
}

function drawSnowflake(g, cx, cy, r) {
  g.save();
  g.translate(cx, cy);
  for (let i = 0; i < 6; i++) {
    g.rotate(Math.PI / 3);
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(0, -r);
    g.moveTo(0, -r * 0.55);
    g.lineTo(r * 0.24, -r * 0.78);
    g.moveTo(0, -r * 0.55);
    g.lineTo(-r * 0.24, -r * 0.78);
    g.stroke();
  }
  g.restore();
}

/**
 * Pure 2D canvas frame renderer for the three Quad Photo Booth frames.
 * Always embeds the game URL (`unrsimulator.com`) legibly in the bottom frame bar.
 */
export function drawPhotoFrame(g, W, H, frameId = 'reno-arch', { site = PHOTO_SITE, players = 1 } = {}) {
  if (!g || !(W > 0) || !(H > 0)) return;
  const minSide = Math.min(W, H);
  const border = Math.max(12, Math.round(minSide * 0.032));
  const topH = Math.max(46, Math.round(minSide * 0.115));
  const botH = Math.max(38, Math.round(minSide * 0.075));

  g.save();
  g.textBaseline = 'middle';

  if (frameId === 'unr-pride') {
    // UNR Blue & Silver varsity double frame
    g.fillStyle = '#002855';
    g.fillRect(0, 0, W, topH);
    g.fillRect(0, H - botH, W, botH);
    g.fillRect(0, 0, border, H);
    g.fillRect(W - border, 0, border, H);

    // Crisp silver double inner rule
    g.strokeStyle = '#c9ced6';
    g.lineWidth = Math.max(3, Math.round(minSide * 0.006));
    g.strokeRect(border * 0.55, topH - border * 0.25, W - border * 1.1, H - topH - botH + border * 0.5);
    g.strokeStyle = 'rgba(255,255,255,0.45)';
    g.lineWidth = Math.max(1.5, Math.round(minSide * 0.0025));
    g.strokeRect(border, topH, W - border * 2, H - topH - botH);

    // Varsity corner accent chevrons
    g.fillStyle = '#c9ced6';
    const cSz = Math.round(border * 1.5);
    for (const [cx, cy, dx, dy] of [[border, topH, 1, 1], [W - border, topH, -1, 1], [border, H - botH, 1, -1], [W - border, H - botH, -1, -1]]) {
      g.beginPath();
      g.moveTo(cx, cy);
      g.lineTo(cx + dx * cSz, cy);
      g.lineTo(cx, cy + dy * cSz);
      g.closePath();
      g.fill();
    }

    // Header
    g.fillStyle = '#ffffff';
    g.textAlign = 'center';
    g.font = `800 ${Math.round(topH * 0.42)}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    g.fillText('NEVADA  ·  THE QUAD', W / 2, topH * 0.46);
    g.fillStyle = '#c9ced6';
    g.font = `600 ${Math.round(topH * 0.22)}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    g.fillText('WOLF PACK CAMPUS PHOTO BOOTH', W / 2, topH * 0.78);
  } else if (frameId === 'winter') {
    // Sierra Winter frosted blue & snow border
    const grad = g.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, '#133152');
    grad.addColorStop(0.5, '#1d4873');
    grad.addColorStop(1, '#102944');
    g.fillStyle = grad;
    g.fillRect(0, 0, W, topH);
    g.fillRect(0, H - botH, W, botH);
    g.fillRect(0, 0, border, H);
    g.fillRect(W - border, 0, border, H);

    // Frosty white trim
    g.strokeStyle = '#e8f3ff';
    g.lineWidth = Math.max(3, Math.round(minSide * 0.0055));
    g.strokeRect(border, topH, W - border * 2, H - topH - botH);

    // Corner snowflakes
    g.strokeStyle = 'rgba(232, 243, 255, 0.85)';
    g.lineWidth = Math.max(1.8, Math.round(minSide * 0.0028));
    const sr = Math.round(topH * 0.26);
    drawSnowflake(g, border + sr * 1.15, topH * 0.5, sr);
    drawSnowflake(g, W - border - sr * 1.15, topH * 0.5, sr);

    // Holiday twinkle dots along top inner edge
    const dots = 11;
    const cols = ['#ffe49a', '#9ad8ff', '#ffffff', '#ffd36b'];
    for (let i = 0; i < dots; i++) {
      const dx = border * 2 + (i / (dots - 1)) * (W - border * 4);
      g.fillStyle = cols[i % cols.length];
      g.beginPath();
      g.arc(dx, topH - Math.max(4, border * 0.28), Math.max(2.5, minSide * 0.0045), 0, Math.PI * 2);
      g.fill();
    }

    g.fillStyle = '#f2f8ff';
    g.textAlign = 'center';
    g.font = `800 ${Math.round(topH * 0.42)}px Georgia, "Times New Roman", serif`;
    g.fillText('WINTER ON THE QUAD', W / 2, topH * 0.45);
    g.fillStyle = '#b9dcff';
    g.font = `600 ${Math.round(topH * 0.21)}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    g.fillText('SIERRA SNOW · RENO, NEVADA', W / 2, topH * 0.77);
  } else {
    // Default: Reno Arch — "THE BIGGEST LITTLE CITY"
    g.fillStyle = '#0c182c';
    g.fillRect(0, 0, W, topH);
    g.fillRect(0, H - botH, W, botH);
    g.fillRect(0, 0, border, H);
    g.fillRect(W - border, 0, border, H);

    // Illuminated gold arch trim bar
    g.strokeStyle = '#f2cf88';
    g.lineWidth = Math.max(3, Math.round(minSide * 0.0055));
    g.strokeRect(border, topH, W - border * 2, H - topH - botH);

    // Subtle glowing arch band behind title
    const archW = Math.min(W - border * 3, W * 0.86);
    const archX = (W - archW) / 2;
    g.fillStyle = '#18325c';
    g.fillRect(archX, topH * 0.14, archW, topH * 0.72);
    g.strokeStyle = '#ffd36b';
    g.lineWidth = Math.max(2, Math.round(minSide * 0.0035));
    g.strokeRect(archX, topH * 0.14, archW, topH * 0.72);

    // Marquee bulbs along top & bottom of arch sign
    const bulbs = 13;
    for (let i = 0; i < bulbs; i++) {
      const bx = archX + 12 + (i / (bulbs - 1)) * (archW - 24);
      const r = Math.max(2.5, minSide * 0.0042);
      g.fillStyle = i % 2 === 0 ? '#ffe596' : '#ffffff';
      g.beginPath(); g.arc(bx, topH * 0.14, r, 0, Math.PI * 2); g.fill();
      g.beginPath(); g.arc(bx, topH * 0.86, r, 0, Math.PI * 2); g.fill();
    }

    // Star emblem & Reno Arch lettering
    g.fillStyle = '#ffd86b';
    g.textAlign = 'center';
    g.font = `900 ${Math.round(topH * 0.36)}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    g.fillText('★  THE BIGGEST LITTLE CITY  ★', W / 2, topH * 0.44);
    g.fillStyle = '#dbe7f6';
    g.font = `700 ${Math.round(topH * 0.20)}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    g.fillText('RENO  ·  THE QUAD PHOTO BOOTH', W / 2, topH * 0.72);
  }

  // Footer strip: place + players tag on left, game URL (`unrsimulator.com`) crisp on right
  const fs = Math.max(13, Math.round(botH * 0.42));
  const padX = Math.max(border + 8, Math.round(W * 0.03));
  const fy = H - botH / 2;
  g.textAlign = 'left';
  g.fillStyle = '#e8f0fa';
  g.font = `700 ${fs}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  const leftText = players > 1 ? `The Quad · ${players} friends posing` : 'The Quad · Reno, NV';
  g.fillText(leftText, padX, fy);

  g.textAlign = 'right';
  g.fillStyle = '#f2cf88';
  g.font = `700 ${fs}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  g.fillText(site, W - padX, fy);
  g.restore();
}

/**
 * Count local + nearby live remote players within PHOTO_FRAME_RADIUS_M of the Photo Booth (capped at PHOTO_MAX_PLAYERS).
 */
export function nearbyBoothPlayers({ player, remotes, boothX, boothZ, radius = PHOTO_FRAME_RADIUS_M, max = PHOTO_MAX_PLAYERS }) {
  const list = [];
  if (player && Number.isFinite(player.x) && Number.isFinite(player.z)) {
    const d = Math.hypot(player.x - boothX, player.z - boothZ);
    if (d <= radius + 2.5) list.push({ id: 'self', dist: d });
  }
  const near = [];
  if (remotes && typeof remotes.values === 'function') {
    for (const r of remotes.values()) {
      if (!r || !r.hasPos || !Number.isFinite(r.x) || !Number.isFinite(r.z)) continue;
      const d = Math.hypot(r.x - boothX, r.z - boothZ);
      if (d <= radius) near.push({ id: r.id, dist: d });
    }
  }
  near.sort((a, b) => a.dist - b.dist);
  for (const r of near) {
    if (list.length >= max) break;
    list.push(r);
  }
  return list;
}

/**
 * Create the interactive Quad Photo Booth UI & fixed-camera portrait controller.
 */
export function createPhotoBooth({
  engine,
  api,
  uiRoot,
  boothSpot, // () => { x, y, z, heading }
  toast = () => {},
  doc = globalThis.document,
  win = globalThis.window,
} = {}) {
  const THREE = engine?.ctx?.THREE;
  const cam = engine?.camera;
  const fixed = THREE ? { pos: new THREE.Vector3(), look: new THREE.Vector3() } : null;

  let active = false;
  let frameId = PHOTO_FRAMES[0].id;
  let showNames = false;
  let timerOn = false;
  let busy = false;
  let countdownId = 0;
  let inputWas = true;
  let sheet = null;
  let countInterval = 0;
  let lastCount = 1;

  // ---- DOM overlay ----
  const root = mk(doc, 'div', 'qf-photo');
  root.hidden = true;
  root.setAttribute('data-qf-photo', '');
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', 'Quad Photo Booth');

  // Live decorative frame guide preview matching the chosen frame
  const guide = mk(doc, 'div', 'qf-photo-guide is-reno-arch');
  const guideTop = mk(doc, 'div', 'qf-photo-guide-top', '★ THE BIGGEST LITTLE CITY ★');
  const guideBot = mk(doc, 'div', 'qf-photo-guide-bot');
  const guideLeft = mk(doc, 'span', '', 'The Quad · Reno, NV');
  const guideSite = mk(doc, 'span', 'qf-photo-guide-site', PHOTO_SITE);
  guideBot.append(guideLeft, guideSite);
  guide.append(guideTop, guideBot);

  const flashEl = mk(doc, 'div', 'qf-photo-flash');
  const countEl = mk(doc, 'div', 'qf-photo-countdown');
  countEl.hidden = true;

  // Top bar: posing count pill + close button
  const topBar = mk(doc, 'div', 'qf-photo-top');
  const posePill = mk(doc, 'span', 'qf-photo-pill', 'In frame: 1 / 4');
  const closeBtn = mk(doc, 'button', 'qf-btn qf-btn-ghost qf-photo-close', 'Leave Booth');
  closeBtn.type = 'button';
  topBar.append(posePill, closeBtn);

  // Bottom control dock: Frames + Emotes + Shutter
  const dock = mk(doc, 'div', 'qf-photo-dock');

  const frameRow = mk(doc, 'div', 'qf-photo-row');
  frameRow.setAttribute('role', 'radiogroup');
  frameRow.setAttribute('aria-label', 'Photo frame');
  const frameBtns = PHOTO_FRAMES.map((f) => {
    const b = mk(doc, 'button', 'qf-chip', f.name);
    b.type = 'button';
    b.dataset.frame = f.id;
    b.setAttribute('role', 'radio');
    b.addEventListener('click', () => { frameId = f.id; syncUi(); });
    frameRow.append(b);
    return b;
  });

  const emoteRow = mk(doc, 'div', 'qf-photo-row qf-photo-emotes');
  emoteRow.setAttribute('aria-label', 'Pose emotes');
  for (const em of PHOTO_EMOTES) {
    const b = mk(doc, 'button', 'qf-chip qf-emote-chip', EMOTE_LABELS[em] || em);
    b.type = 'button';
    b.dataset.emote = em;
    b.addEventListener('click', () => {
      try { api?.emote?.(em); } catch { /* ignore */ }
    });
    emoteRow.append(b);
  }

  const actionRow = mk(doc, 'div', 'qf-photo-actions');
  const namesBtn = mk(doc, 'button', 'qf-chip', 'Names');
  namesBtn.type = 'button';
  namesBtn.addEventListener('click', () => { showNames = !showNames; syncUi(); });

  const timerBtn = mk(doc, 'button', 'qf-chip', '3s Timer');
  timerBtn.type = 'button';
  timerBtn.addEventListener('click', () => { timerOn = !timerOn; syncUi(); });

  const snapBtn = mk(doc, 'button', 'qf-btn qf-btn-primary qf-photo-snap', 'Snap PNG');
  snapBtn.type = 'button';
  snapBtn.setAttribute('data-qf-snap', '');

  actionRow.append(namesBtn, timerBtn, snapBtn);
  dock.append(frameRow, emoteRow, actionRow);
  root.append(guide, topBar, countEl, dock, flashEl);
  if (uiRoot && typeof uiRoot.append === 'function') uiRoot.append(root);

  function syncPoseCount() {
    const spot = boothSpot?.();
    if (!spot) return 1;
    const list = nearbyBoothPlayers({
      player: engine?.player,
      remotes: engine?.net?.players,
      boothX: spot.x,
      boothZ: spot.z,
    });
    lastCount = Math.max(1, list.length);
    posePill.textContent = `In frame: ${lastCount} / ${PHOTO_MAX_PLAYERS}`;
    guideLeft.textContent = lastCount > 1 ? `The Quad · ${lastCount} friends posing` : 'The Quad · Reno, NV';
    return lastCount;
  }

  function syncUi() {
    for (const b of frameBtns) {
      const on = b.dataset.frame === frameId;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-checked', String(on));
    }
    namesBtn.classList.toggle('is-on', showNames);
    namesBtn.setAttribute('aria-pressed', String(showNames));
    timerBtn.classList.toggle('is-on', timerOn);
    timerBtn.setAttribute('aria-pressed', String(timerOn));
    guide.className = `qf-photo-guide is-${frameId}`;
    const meta = PHOTO_FRAMES.find((f) => f.id === frameId) || PHOTO_FRAMES[0];
    const headline = meta.header || meta.name || 'QUAD PHOTO BOOTH';
    guideTop.textContent = frameId === 'reno-arch' ? `★ ${headline} ★` : headline;
    doc?.documentElement?.classList?.toggle?.('photo-names', showNames);
  }

  function aimBoothCamera() {
    if (!fixed || !cam) return;
    const spot = boothSpot?.();
    if (!spot) return;
    // Place camera in front of the Photo Booth facing straight back at the posing deck & Reno Arch topper;
    // pull back smoothly on narrow portrait viewports so the full booth and up to 4 posers never clip horizontally.
    const aspect = Number(cam.aspect) > 0
      ? Number(cam.aspect)
      : ((win?.innerWidth || 1280) / Math.max(1, win?.innerHeight || 720));
    const dist = aspect < 1 ? Math.min(8.6, 4.85 / Math.max(0.56, aspect)) : 4.85;
    const fx = Math.cos(spot.heading), fz = -Math.sin(spot.heading);
    const camX = spot.x + fx * dist;
    const camZ = spot.z + fz * dist;
    const gy = engine?.ctx?.heightAt?.(camX, camZ) ?? spot.y ?? 0;
    fixed.pos.set(camX, gy + (aspect < 1 ? 1.85 : 1.62), camZ);
    fixed.look.set(spot.x, (spot.y ?? gy) + 1.48, spot.z);
    cam.fov = 52;
    cam.updateProjectionMatrix?.();
  }

  function renderCanvas() {
    aimBoothCamera();
    if (fixed && cam) {
      cam.position.copy(fixed.pos);
      cam.lookAt(fixed.look);
      cam.updateMatrixWorld?.();
    }
    const players = syncPoseCount();
    const r = engine?.renderer;
    const cv = r?.domElement;
    const cw = Math.max(320, win?.innerWidth || cv?.width || 1280);
    const ch = Math.max(240, win?.innerHeight || cv?.height || 720);
    const pr = r?.getPixelRatio?.() || 1;
    const scale = Math.min(Math.max(pr, 1), MAX_EDGE / Math.max(cw, ch));
    const out = doc.createElement('canvas');
    out.width = Math.max(320, Math.round(cw * scale));
    out.height = Math.max(240, Math.round(ch * scale));
    const g = out.getContext('2d');
    if (r && cv && engine?.scene && cam) {
      r.render(engine.scene, cam);
      g.drawImage(cv, 0, 0, out.width, out.height);
    } else {
      g.fillStyle = '#142642';
      g.fillRect(0, 0, out.width, out.height);
    }
    if (showNames) {
      const ov = doc.getElementById?.('net-overlay');
      if (ov && ov.width && ov.height) g.drawImage(ov, 0, 0, out.width, out.height);
    }
    drawPhotoFrame(g, out.width, out.height, frameId, { site: PHOTO_SITE, players });
    return out;
  }

  async function capturePng() {
    const out = renderCanvas();
    const blob = await new Promise((res) => out.toBlob(res, 'image/png'));
    if (!blob) throw new Error('PNG capture failed');
    return {
      blob,
      name: photoFileName(frameId),
      frameId,
      width: out.width,
      height: out.height,
      players: lastCount,
      dataUrl: typeof out.toDataURL === 'function' ? out.toDataURL('image/png') : null,
    };
  }

  function closeSheet() {
    if (!sheet) return;
    const old = sheet.objUrl;
    if (old) setTimeout(() => { try { URL.revokeObjectURL(old); } catch { /* ignore */ } }, 60000);
    sheet.box.remove();
    sheet = null;
  }

  function openSheet(shot) {
    closeSheet();
    const objUrl = typeof URL?.createObjectURL === 'function' ? URL.createObjectURL(shot.blob) : (shot.dataUrl || '');
    const file = typeof File === 'function' ? new File([shot.blob], shot.name, { type: 'image/png' }) : null;

    const box = mk(doc, 'div', 'qf-photo-sheet');
    box.setAttribute('data-qf-photo-sheet', '');
    const scrim = mk(doc, 'div', 'qf-photo-scrim');
    const card = mk(doc, 'div', 'qf-photo-card');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', 'Saved Photo Booth picture');

    const img = mk(doc, 'img', 'qf-photo-preview');
    img.alt = 'Quad Photo Booth PNG preview';
    img.src = objUrl;
    img.draggable = false;

    const note = mk(doc, 'p', 'qf-photo-note', 'Made on your device. Never uploaded.');
    const acts = mk(doc, 'div', 'qf-photo-sheet-acts');

    const shareBtn = mk(doc, 'button', 'qf-btn qf-btn-primary', 'Share');
    shareBtn.type = 'button';
    const hasShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
    let canFiles = false;
    try { canFiles = !!file && hasShare && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] }); } catch { canFiles = false; }
    shareBtn.hidden = !canFiles;

    const saveBtn = mk(doc, 'button', canFiles ? 'qf-btn' : 'qf-btn qf-btn-primary', 'Save PNG');
    saveBtn.type = 'button';
    saveBtn.setAttribute('data-qf-save-png', '');

    const retakeBtn = mk(doc, 'button', 'qf-btn', 'Retake');
    retakeBtn.type = 'button';
    const doneBtn = mk(doc, 'button', 'qf-btn qf-btn-ghost', 'Done');
    doneBtn.type = 'button';

    shareBtn.addEventListener('click', () => {
      let data = { files: [file] };
      if (!WEBKIT) {
        const full = { files: [file], title: 'UNR Simulator · The Quad', text: 'Photo from The Quad in UNR Simulator!', url: `https://${PHOTO_SITE}` };
        try { if (navigator.canShare(full)) data = full; } catch { /* files only */ }
      }
      try {
        navigator.share(data).catch((e) => {
          if (e && e.name !== 'AbortError') toast('Sharing did not work here. Use Save PNG.');
        });
      } catch {
        toast('Sharing did not work here. Use Save PNG.');
      }
    });

    saveBtn.addEventListener('click', () => {
      const a = mk(doc, 'a');
      a.href = objUrl;
      a.download = shot.name;
      a.rel = 'noopener';
      a.style.display = 'none';
      doc.body?.append?.(a);
      a.click();
      a.remove();
      toast('Saved PNG to your device.');
    });
    retakeBtn.addEventListener('click', () => closeSheet());
    doneBtn.addEventListener('click', () => exit());
    scrim.addEventListener('click', () => closeSheet());

    acts.append(shareBtn, saveBtn, retakeBtn, doneBtn);
    card.append(img, note, acts);
    box.append(scrim, card);
    root.append(box);
    sheet = { box, objUrl, shot };
  }

  async function doSnap() {
    if (!active || busy) return;
    busy = true;
    snapBtn.disabled = true;
    try {
      const shot = await capturePng();
      if (!active) return null;
      flashEl.classList.remove('go');
      void flashEl.offsetWidth;
      flashEl.classList.add('go');
      openSheet(shot);
      return shot;
    } catch (e) {
      console.error('[quadfun] photobooth', e);
      toast('Could not capture photo.');
      return null;
    } finally {
      busy = false;
      snapBtn.disabled = false;
    }
  }

  function snap() {
    if (!active || busy || countdownId) return;
    if (!timerOn) { void doSnap(); return; }
    let left = 3;
    countEl.textContent = String(left);
    countEl.hidden = false;
    countdownId = setInterval(() => {
      left -= 1;
      if (left <= 0) {
        clearInterval(countdownId);
        countdownId = 0;
        countEl.hidden = true;
        void doSnap();
      } else {
        countEl.textContent = String(left);
      }
    }, 1000);
  }

  function onKey(e) {
    if (!active) return;
    if (e.code === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation?.();
      if (sheet) closeSheet();
      else exit();
    } else if ((e.code === 'Enter' || e.code === 'Space') && !sheet) {
      const tag = e.target?.tagName;
      if (tag === 'BUTTON') return;
      e.preventDefault();
      e.stopImmediatePropagation?.();
      snap();
    }
  }

  function enter() {
    if (active) return true;
    const spot = boothSpot?.();
    if (!spot) return false;
    closeSheet();
    engine?.autopilot?.cancel?.();
    if (engine?.player) {
      engine.player.vx = 0; engine.player.vz = 0; engine.player.speed = 0;
      // Gently face toward the camera so the player faces out of the booth cleanly
      engine.player.heading = spot.heading;
    }
    inputWas = engine?.input ? engine.input.enabled : true;
    if (engine?.input) { engine.input.enabled = false; engine.input.keys?.clear?.(); }
    api?.input?.setJoystick?.(0, 0);
    aimBoothCamera();
    if (engine?.follow && fixed) engine.follow.fixed = fixed;
    active = true;
    root.hidden = false;
    uiRoot?.classList?.add?.('photo-on');
    doc?.documentElement?.classList?.add?.('photo-on');
    syncUi();
    syncPoseCount();
    countInterval = setInterval(syncPoseCount, 500);
    win?.addEventListener?.('keydown', onKey, true);
    return true;
  }

  function exit() {
    if (!active) return;
    if (countdownId) { clearInterval(countdownId); countdownId = 0; countEl.hidden = true; }
    if (countInterval) { clearInterval(countInterval); countInterval = 0; }
    closeSheet();
    active = false;
    root.hidden = true;
    win?.removeEventListener?.('keydown', onKey, true);
    if (engine?.follow && fixed && engine.follow.fixed === fixed) {
      engine.follow.fixed = null;
      engine.follow.inited = false;
    }
    engine?.resize?.();
    if (engine?.input) {
      engine.input.enabled = inputWas;
      engine.input.keys?.clear?.();
    }
    uiRoot?.classList?.remove?.('photo-on');
    doc?.documentElement?.classList?.remove?.('photo-on', 'photo-names');
  }

  snapBtn.addEventListener('click', snap);
  closeBtn.addEventListener('click', exit);

  return {
    get active() { return active; },
    get frameId() { return frameId; },
    setFrame(id) {
      if (PHOTO_FRAMES.some((f) => f.id === id)) { frameId = id; syncUi(); }
    },
    enter,
    exit,
    snap,
    capturePng,
    openPreview: openSheet,
    dispose() {
      exit();
      root.remove?.();
    },
  };
}
