// Photo mode (loaded on first use). Hides the interface, frees the camera inside a short cylinder around the player,
// and makes a picture on demand.
//
// How it sits on the engine without editing it:
//  - the camera: engine.follow.fixed = { pos, look } is the engine's own fixed-camera seam. While it is set the engine
//    does not move the player, so the player stands still for the whole session (the server sees a standing player).
//  - the time of day: only the atmosphere is told (sky, sun, windows, lamps). engine.timeOverride, the simulated
//    players' schedule and the HUD keep their own clock, and leaving photo mode puts the sky back.
//  - the picture: the WebGL canvas is drawn once at picture size and copied to a 2D canvas inside the same task, so the
//    game never needs preserveDrawingBuffer. Name tags live on a separate 2D canvas (#net-overlay) and are copied in
//    only when the player turns "Names" on.
// Nothing here talks to a server. A picture leaves the device only through Save or the system share sheet.
import './photo.css';
import { SITE, FOV_MIN, FOV_MAX, placeName, fileName, pictureSize, clampCamera, clock } from './caption.js';
import { spotUrl } from './spot.js';

const MAX_EDGE = 2560; // a big desktop window already draws more than LONG_EDGE: keep it, up to this
const svg = (d) => `<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  close: svg('<path d="M5 5l14 14M19 5L5 19"/>'),
  up: svg('<path d="M6 14.5l6-6 6 6"/>'),
  down: svg('<path d="M6 9.5l6 6 6-6"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  minus: svg('<path d="M5 12h14"/>'),
};
// Safari's engine: Safari itself, and every browser on iPhone and iPad (an iPad may call itself a Mac)
const UA = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
const WEBKIT = /iPhone|iPad|iPod/.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1) || (/Safari\//.test(UA) && !/Chrome|Chromium|Android|Edg\//.test(UA));
const wrap = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
function button(cls, label, html) {
  const b = el('button', cls); b.type = 'button';
  if (html) { b.innerHTML = html; b.setAttribute('aria-label', label); b.title = label; } else b.textContent = label;
  b.addEventListener('click', (e) => { if (e.detail) b.blur(); }); // after a tap or a mouse click the button must not keep focus (Space would press it again); a keyboard press keeps it
  return b;
}

export function createPhotoMode({ engine, api, uiRoot }) {
  const ctx = engine.ctx, THREE = ctx.THREE, cam = engine.camera;
  const fixed = { pos: new THREE.Vector3(), look: new THREE.Vector3() };
  const v3 = new THREE.Vector3();
  const st = { active: false, yaw: 0, tilt: 0, fov: 60, hours: null, caption: true, names: false, padX: 0, padY: 0, vert: 0, zoom: 0, busy: false };
  const keys = new Set();
  let raf = 0, last = 0, inputWas = true, pendingEnter = 0, placeAt = 0, place = '', sheet = null, toastT = 0;
  const isCampus = (p) => ctx.building(p.ref)?.campus === true;
  const areas = new Map((engine.world.areas || []).map((a) => [a.id, a.ring]));
  const outlineOf = (p) => (p.ref && areas.get(p.ref)) || null;

  // ---------------------------------------------------------------- DOM
  const root = el('div', 'photo'); root.hidden = true;
  const stage = el('div', 'photo-stage');
  const flash = el('div', 'photo-flash');
  const strip = el('div', 'photo-strip');
  const stripPlace = el('span', 'photo-strip-place'), stripSite = el('span', 'photo-strip-site', SITE);
  strip.append(stripPlace, stripSite);
  const hint = el('div', 'photo-hint', api.isMobile ? 'Drag to look around. Pinch to zoom.' : 'Drag to look around. W A S D to move, Q and E to go down and up, wheel to zoom. Enter takes the picture.');
  const closeBtn = button('icon-btn photo-close', 'Leave photo mode', ICON.close);
  const pad = el('div', 'photo-pad'); pad.setAttribute('role', 'group'); pad.setAttribute('aria-label', 'Move the camera');
  const knob = el('div', 'photo-knob'); pad.append(knob);
  const side = el('div', 'photo-side');
  const upBtn = button('icon-btn', 'Camera up', ICON.up), downBtn = button('icon-btn', 'Camera down', ICON.down);
  const inBtn = button('icon-btn', 'Zoom in', ICON.plus), outBtn = button('icon-btn', 'Zoom out', ICON.minus);
  side.append(upBtn, inBtn, downBtn, outBtn);
  const shutter = button('photo-shutter', 'Take picture', '<i></i>');
  const panel = el('div', 'photo-panel');
  const timeRow = el('label', 'photo-time');
  const timeName = el('span', 'photo-time-name', 'Time');
  const slider = el('input', 'photo-range allow-scroll'); // allow-scroll: the HUD's page-scroll guard leaves this element's touches alone
  slider.type = 'range'; slider.min = '0'; slider.max = '24'; slider.step = '0.25'; slider.setAttribute('aria-label', 'Time of day in the picture');
  const timeVal = el('span', 'photo-time-val');
  timeRow.append(timeName, slider, timeVal);
  const row = el('div', 'photo-row');
  const capBtn = button('btn btn-sm', 'Caption'), namesBtn = button('btn btn-sm', 'Names'), flipBtn = button('btn btn-sm', 'Flip'), linkBtn = button('btn btn-sm', 'Copy link');
  flipBtn.title = 'Move the camera to the other side of your character (F)';
  row.append(capBtn, namesBtn, flipBtn, linkBtn);
  panel.append(timeRow, row);
  const toastEl = el('div', 'photo-toast'); toastEl.setAttribute('role', 'status'); toastEl.hidden = true;
  root.append(stage, strip, hint, closeBtn, pad, side, shutter, panel, flash, toastEl);
  uiRoot.append(root);

  function toast(text) {
    toastEl.textContent = text; toastEl.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(() => { toastEl.hidden = true; }, 2600);
  }
  function syncToggles() {
    capBtn.classList.toggle('is-on', st.caption); capBtn.setAttribute('aria-pressed', String(st.caption));
    namesBtn.classList.toggle('is-on', st.names); namesBtn.setAttribute('aria-pressed', String(st.names));
    strip.hidden = !st.caption;
    document.documentElement.classList.toggle('photo-names', st.names);
  }
  const nowHours = () => (st.hours != null ? st.hours : engine.atmosphere?.getState?.()?.hours ?? engine.renoHours());
  function syncTime() { timeVal.textContent = clock(nowHours()); if (document.activeElement !== slider) slider.value = String(Math.round(nowHours() * 4) / 4); }
  function syncPlace(force) {
    const now = performance.now();
    if (!force && now - placeAt < 500) return;
    placeAt = now;
    const p = engine.player;
    const name = placeName(api.places?.length ? api.places : engine.world.places, p.x, p.z, isCampus, 170, outlineOf);
    if (name !== place) { place = name; stripPlace.textContent = name; }
  }

  // ---------------------------------------------------------------- camera
  function setFov(f) { st.fov = clamp(f, FOV_MIN, FOV_MAX); }
  function aim() {
    const p = engine.player;
    const c = clampCamera(fixed.pos.x, fixed.pos.y, fixed.pos.z, p, ctx.heightAt);
    fixed.pos.set(c[0], c[1], c[2]);
    const ct = Math.cos(st.tilt);
    // the look point doubles as the engine's detail and shadow focus: keep it about as far away as the player is
    const d = clamp(Math.hypot(p.x - c[0], p.y + 1 - c[1], p.z - c[2]), 4, 40);
    fixed.look.set(c[0] + Math.cos(st.yaw) * ct * d, c[1] + Math.sin(st.tilt) * d, c[2] - Math.sin(st.yaw) * ct * d);
    if (cam.fov !== st.fov) { cam.fov = st.fov; cam.updateProjectionMatrix(); } // the engine resets it on resize
  }
  // a camera that ended up inside a building (zoomed far out when photo mode opened, or the server moved the player):
  // walk it toward the player's head until it is in the open
  function unstick() {
    const p = engine.player, o = fixed.pos;
    if (!engine.collision.solidAt(o.x, o.y, o.z)) return;
    const hx = p.x, hy = p.y + 1.45, hz = p.z;
    for (let i = 9; i >= 0; i--) { // whole steps: the last one (the head itself) is always taken
      const k = i / 10, x = hx + (o.x - hx) * k, y = hy + (o.y - hy) * k, z = hz + (o.z - hz) * k;
      if (i === 0 || !engine.collision.solidAt(x, y, z)) { o.set(x, y, z); return; }
    }
  }
  function move(x, y, z) {
    const p = engine.player, o = fixed.pos, solid = (c) => engine.collision.solidAt(c[0], c[1], c[2]);
    // straight there, else slide along one axis, else only up or down; never into a building
    for (const [tx, tz] of [[x, z], [x, o.z], [o.x, z], [o.x, o.z]]) {
      const c = clampCamera(tx, y, tz, p, ctx.heightAt);
      if (!solid(c)) { o.set(c[0], c[1], c[2]); return; }
    }
  }
  // to the other side of the player, looking back: from behind your character to in front of it
  function flip() {
    const p = engine.player, o = fixed.pos;
    let dx = o.x - p.x, dz = o.z - p.z;
    if (Math.hypot(dx, dz) < 1.5) { dx = -Math.cos(st.yaw) * 4; dz = Math.sin(st.yaw) * 4; } // camera on top of the player: step out first
    for (let k = 1; k > 0.15; k -= 0.15) {
      const c = clampCamera(p.x - dx * k, o.y, p.z - dz * k, p, ctx.heightAt);
      if (!engine.collision.solidAt(c[0], c[1], c[2])) { o.set(c[0], c[1], c[2]); break; }
    }
    st.yaw = wrap(st.yaw + Math.PI);
    aim();
  }
  function tick(now) {
    if (!st.active) return;
    raf = requestAnimationFrame(tick);
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000)); last = now;
    let mx = st.padX, my = st.padY, up = st.vert, zm = st.zoom;
    if (!sheet) {
      if (keys.has('KeyW') || keys.has('ArrowUp')) my += 1;
      if (keys.has('KeyS') || keys.has('ArrowDown')) my -= 1;
      if (keys.has('KeyD') || keys.has('ArrowRight')) mx += 1;
      if (keys.has('KeyA') || keys.has('ArrowLeft')) mx -= 1;
      if (keys.has('KeyE')) up += 1;
      if (keys.has('KeyQ')) up -= 1;
      if (keys.has('Equal') || keys.has('NumpadAdd')) zm -= 1;
      if (keys.has('Minus') || keys.has('NumpadSubtract')) zm += 1;
    }
    if (mx || my || up) {
      const sp = (keys.has('ShiftLeft') || keys.has('ShiftRight') ? 9 : 3.5) * dt;
      const fx = Math.cos(st.yaw), fz = -Math.sin(st.yaw), rx = Math.sin(st.yaw), rz = Math.cos(st.yaw);
      move(fixed.pos.x + (fx * my + rx * mx) * sp, fixed.pos.y + up * sp, fixed.pos.z + (fz * my + rz * mx) * sp);
    }
    if (zm) setFov(st.fov * Math.pow(1.9, zm * dt));
    aim(); unstick(); syncPlace(false);
    if (st.hours == null) syncTime();
  }

  // look: drag with one pointer; pinch with two; wheel
  const ptrs = new Map(); let pinch = 0;
  const pdist = () => { const [a, b] = [...ptrs.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  stage.addEventListener('pointerdown', (e) => {
    if (ptrs.size >= 2) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { stage.setPointerCapture(e.pointerId); } catch { /* the pointer is already gone */ }
    pinch = ptrs.size === 2 ? pdist() : 0;
    e.preventDefault();
  });
  stage.addEventListener('pointermove', (e) => {
    const p = ptrs.get(e.pointerId); if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
    if (ptrs.size === 1) {
      const k = 0.0048 * (st.fov / 60); // finer when zoomed in; same directions as the game's own drag-look
      st.yaw = wrap(st.yaw - dx * k); st.tilt = clamp(st.tilt - dy * k, -1.35, 1.35);
    } else if (ptrs.size === 2 && pinch > 0) {
      const d = pdist();
      if (d > 8) { setFov(st.fov * (pinch / d)); pinch = d; }
    }
    e.preventDefault();
  });
  const ptrEnd = (e) => { if (ptrs.delete(e.pointerId)) pinch = 0; };
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) stage.addEventListener(t, ptrEnd);
  stage.addEventListener('wheel', (e) => { setFov(st.fov * Math.pow(1.08, Math.sign(e.deltaY))); e.preventDefault(); }, { passive: false });
  stage.addEventListener('contextmenu', (e) => e.preventDefault());

  // move pad: drag from its centre; x right, y forward
  let padId = null;
  function padMove(e) {
    const r = pad.getBoundingClientRect(), R = r.width * 0.36;
    let dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
    const d = Math.hypot(dx, dy); if (d > R) { dx *= R / d; dy *= R / d; }
    knob.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
    st.padX = Math.abs(dx / R) < 0.12 ? 0 : dx / R; st.padY = Math.abs(dy / R) < 0.12 ? 0 : -dy / R;
  }
  function padEnd() { padId = null; st.padX = st.padY = 0; knob.style.transform = ''; }
  // let go of everything held: keys, pad, hold buttons, drag (the window lost focus, or photo mode closes)
  function release() {
    keys.clear(); padEnd(); ptrs.clear(); pinch = 0; st.vert = st.zoom = 0;
    for (const b of [upBtn, downBtn, inBtn, outBtn]) b.classList.remove('is-down');
  }
  pad.addEventListener('pointerdown', (e) => { if (padId !== null) return; padId = e.pointerId; try { pad.setPointerCapture(e.pointerId); } catch { /* gone */ } padMove(e); e.preventDefault(); });
  pad.addEventListener('pointermove', (e) => { if (e.pointerId === padId) { padMove(e); e.preventDefault(); } });
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) pad.addEventListener(t, (e) => { if (e.pointerId === padId) padEnd(); });
  // hold buttons: camera up / down, zoom in / out
  function hold(btn, on, off) {
    btn.addEventListener('pointerdown', (e) => { e.preventDefault(); btn.classList.add('is-down'); on(); });
    for (const t of ['pointerup', 'pointercancel', 'pointerleave']) btn.addEventListener(t, () => { btn.classList.remove('is-down'); off(); });
    // keyboard and switch access: one press is one step
    btn.addEventListener('click', (e) => { if (e.detail === 0) { on(); setTimeout(off, 180); } });
  }
  hold(upBtn, () => { st.vert = 1; }, () => { st.vert = 0; });
  hold(downBtn, () => { st.vert = -1; }, () => { st.vert = 0; });
  hold(inBtn, () => { st.zoom = -1; }, () => { st.zoom = 0; });
  hold(outBtn, () => { st.zoom = 1; }, () => { st.zoom = 0; });
  for (const e of [pad, side, panel, shutter, closeBtn]) e.addEventListener('contextmenu', (ev) => ev.preventDefault());

  slider.addEventListener('input', () => {
    st.hours = clamp(parseFloat(slider.value) || 0, 0, 24) % 24;
    engine.atmosphere.setTimeOverride(st.hours);
    timeVal.textContent = clock(st.hours);
  });
  slider.addEventListener('change', () => slider.blur());
  capBtn.addEventListener('click', () => { st.caption = !st.caption; syncToggles(); });
  namesBtn.addEventListener('click', () => { st.names = !st.names; syncToggles(); });
  flipBtn.addEventListener('click', () => flip());
  linkBtn.addEventListener('click', () => copyLink());
  closeBtn.addEventListener('click', () => exit());
  shutter.addEventListener('click', () => shoot());

  // ---------------------------------------------------------------- the link
  function link() {
    const p = engine.player;
    // the visitor stands where the player stands and looks the way this camera looks, with the game's follow camera
    return spotUrl(location.origin + location.pathname, { x: p.x, z: p.z, yaw: st.yaw, pitch: -st.tilt, hours: nowHours() });
  }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* no permission or no API: the old way */ }
    try {
      const t = el('textarea'); t.value = text; t.setAttribute('readonly', ''); t.style.cssText = 'position:fixed;left:-99px;top:0;width:1px;height:1px;opacity:0';
      document.body.append(t); t.select(); t.setSelectionRange(0, text.length);
      const ok = document.execCommand('copy'); t.remove(); return ok;
    } catch { return false; }
  }
  async function copyLink(url = link()) {
    if (await copyText(url)) toast('Link copied');
    else window.prompt('Copy this link', url); // last resort: the browser's own box, the address already selected
  }

  // ---------------------------------------------------------------- the picture
  function drawStrip(g, W, H, name) {
    // 5% of the short side; 6% on an upright picture, which is looked at on a narrow screen (photo.css draws the same)
    const S = Math.round(Math.min(W, H) * (H > W ? 0.06 : 0.05)), fs = Math.round(S * 0.5), padX = Math.round(S * 0.5);
    g.fillStyle = 'rgba(8, 18, 32, 0.78)'; g.fillRect(0, H - S, W, S);
    g.textBaseline = 'middle';
    g.font = `500 ${fs}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
    g.fillStyle = '#c9d4e3'; g.textAlign = 'right';
    g.fillText(SITE, W - padX, H - S / 2 + 1);
    const room = W - padX * 3 - g.measureText(SITE).width;
    g.font = `700 ${fs}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
    let text = name;
    while (text.length > 4 && g.measureText(text).width > room) text = text.slice(0, -2).trimEnd() + '…';
    g.fillStyle = '#ffffff'; g.textAlign = 'left';
    g.fillText(text, padX, H - S / 2 + 1);
  }
  /** Draws the scene once at picture size and returns a 2D canvas with the picture. Synchronous on purpose. */
  function render() {
    aim(); cam.position.copy(fixed.pos); cam.lookAt(fixed.look); cam.updateMatrixWorld();
    syncPlace(true);
    const r = engine.renderer, gl = r.getContext(), cv = r.domElement;
    const cw = innerWidth, ch = innerHeight, pr = r.getPixelRatio();
    const kOut = Math.max(1, Math.min(Math.max(pr, pictureSize(cw, ch).scale), MAX_EDGE / Math.max(cw, ch))); // picture pixels per CSS pixel
    const kDraw = Math.max(pr, kOut);
    const out = document.createElement('canvas');
    out.width = Math.round(cw * kOut); out.height = Math.round(ch * kOut);
    const g = out.getContext('2d');
    const sized = []; // point sprites (rain, snow) size themselves by pixel ratio
    try {
      if (kDraw !== pr) {
        r.setDrawingBufferSize(cw, ch, kDraw);
        if (gl.drawingBufferWidth !== cv.width || gl.drawingBufferHeight !== cv.height) r.setDrawingBufferSize(cw, ch, pr); // the device refused that size
        else engine.scene.traverse((o) => { const u = o.material?.uniforms?.uPixelRatio; if (u) { sized.push([u, u.value]); u.value = kDraw; } });
      }
      r.render(engine.scene, cam);
      g.drawImage(cv, 0, 0, out.width, out.height);
    } finally {
      for (const [u, v] of sized) u.value = v;
      if (r.getPixelRatio() !== pr) { r.setPixelRatio(pr); r.render(engine.scene, cam); } // the screen never shows the big frame
    }
    if (st.names) { const ov = document.getElementById('net-overlay'); if (ov && ov.width && ov.height) g.drawImage(ov, 0, 0, out.width, out.height); }
    if (st.caption) drawStrip(g, out.width, out.height, place);
    return out;
  }
  /** -> { blob, name, place, url, width, height } */
  async function capture() {
    const out = render();
    const blob = await new Promise((res) => out.toBlob(res, 'image/jpeg', 0.92));
    if (!blob) throw new Error('the browser returned no picture');
    return { blob, name: fileName(place), place, url: link(), width: out.width, height: out.height };
  }
  async function shoot() {
    if (st.busy || sheet || !st.active) return;
    st.busy = true;
    try {
      const shot = await capture();
      if (!st.active) return; // left photo mode while the picture was being encoded: no sheet for a closed mode
      flash.classList.remove('go'); void flash.offsetWidth; flash.classList.add('go');
      openSheet(shot);
    } catch (e) { console.error('photo', e); toast('The picture could not be made'); } finally { st.busy = false; }
  }

  // ---------------------------------------------------------------- save and send
  function openSheet(shot) {
    closeSheet();
    const file = typeof File === 'function' ? new File([shot.blob], shot.name, { type: 'image/jpeg' }) : null;
    const objUrl = URL.createObjectURL(shot.blob);
    const box = el('div', 'photo-sheet');
    const scrim = el('div', 'photo-scrim');
    const card = el('div', 'photo-card'); card.setAttribute('role', 'dialog'); card.setAttribute('aria-label', 'Your picture');
    const img = el('img', 'photo-preview'); img.alt = `Picture taken at ${shot.place} in UNR Simulator`; img.src = objUrl; img.draggable = false;
    const note = el('p', 'photo-note', api.isMobile ? 'It stays on your device unless you share it. You can also hold the picture to save it.' : 'It stays on your device unless you share it.');
    const acts = el('div', 'photo-acts');
    const shareBtn = button('btn btn-primary', 'Share picture'), shareLinkBtn = button('btn', 'Share link'), saveBtn = button('btn', 'Save'), copyBtn = button('btn', 'Copy link'), backBtn = button('btn btn-ghost', 'Back');
    // Web Share. The call must come straight from the tap, so the file is ready before the button exists.
    // WebKit (Safari, and every browser on iPhone and iPad) has open bugs when a file travels together with text or a
    // link: the picture is dropped (bugs.webkit.org 251500) or the call is refused (244408). There the picture goes
    // alone and the link has its own button; elsewhere one share carries picture, words and link.
    const hasShare = typeof navigator.share === 'function';
    let canFiles = false;
    try { canFiles = !!file && hasShare && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] }); } catch { canFiles = false; }
    shareBtn.hidden = !canFiles; shareLinkBtn.hidden = !hasShare;
    if (!canFiles) saveBtn.classList.add('btn-primary');
    const failed = (e) => { if (e && e.name !== 'AbortError') toast('Sharing did not work here. Use Save or Copy link.'); };
    shareBtn.addEventListener('click', () => {
      let data = { files: [file] };
      if (!WEBKIT) {
        const full = { files: [file], title: 'UNR Simulator', text: `${shot.place}, UNR Simulator`, url: shot.url };
        try { if (navigator.canShare(full)) data = full; } catch { /* the picture alone */ }
      }
      try { navigator.share(data).catch(failed); } catch (e) { failed(e); }
    });
    shareLinkBtn.addEventListener('click', () => {
      try { navigator.share({ title: 'UNR Simulator', url: shot.url }).catch(failed); } catch (e) { failed(e); }
    });
    saveBtn.addEventListener('click', () => {
      const a = el('a'); a.href = objUrl; a.download = shot.name; a.rel = 'noopener'; a.style.display = 'none';
      document.body.append(a); a.click(); a.remove();
    });
    copyBtn.addEventListener('click', () => copyLink(shot.url));
    backBtn.addEventListener('click', () => closeSheet());
    scrim.addEventListener('click', () => closeSheet());
    acts.append(shareBtn, shareLinkBtn, saveBtn, copyBtn, backBtn);
    card.append(img, note, acts);
    box.append(scrim, card);
    root.append(box);
    sheet = { box, objUrl, shot };
    root.classList.add('has-sheet');
  }
  function closeSheet() {
    if (!sheet) return;
    const old = sheet.objUrl;
    setTimeout(() => URL.revokeObjectURL(old), 60000); // a Save started just before closing still finds the picture
    sheet.box.remove(); sheet = null;
    root.classList.remove('has-sheet');
  }

  // ---------------------------------------------------------------- in and out
  function begin() {
    const p = engine.player, f = engine.follow;
    if (st.active || f.fixed) return;
    closeSheet();
    engine.autopilot?.cancel?.();
    p.vx = p.vz = 0; p.bikeSpeed = 0; p.speed = 0; // stand still, like after a teleport
    cam.getWorldDirection(v3);
    st.yaw = Math.atan2(-v3.z, v3.x); st.tilt = Math.asin(clamp(v3.y, -1, 1));
    st.fov = cam.fov; st.hours = null; st.padX = st.padY = st.vert = st.zoom = 0;
    fixed.pos.copy(cam.position);
    inputWas = engine.input.enabled; engine.input.enabled = false; engine.input.keys.clear(); keys.clear();
    api.input?.setJoystick?.(0, 0);
    aim(); unstick();
    f.fixed = fixed;
    st.active = true;
    uiRoot.classList.add('photo-on'); document.documentElement.classList.add('photo-on');
    root.hidden = false;
    hint.classList.remove('go'); void hint.offsetWidth; hint.classList.add('go');
    syncToggles(); syncTime(); syncPlace(true);
    last = performance.now(); raf = requestAnimationFrame(tick);
  }
  /** ok(): asked again after waiting for a jump to end (a panel may have opened meanwhile). */
  function enter(ok = () => true) {
    if (st.active || pendingEnter) return;
    // a jump finishes first: a frozen player in mid-air would look like hovering to the server
    const t0 = performance.now();
    const wait = () => {
      pendingEnter = 0;
      if (!ok()) return;
      if (engine.player.grounded) begin();
      else if (performance.now() - t0 < 1500) pendingEnter = requestAnimationFrame(wait);
    };
    wait();
  }
  function exit() {
    if (!st.active) return;
    closeSheet();
    st.active = false; cancelAnimationFrame(raf); release();
    const f = engine.follow, i = engine.input;
    if (f.fixed === fixed) f.fixed = null;
    f.inited = false;
    if (st.hours != null) engine.atmosphere.setTimeOverride(engine.timeOverride); // back to the game's own clock
    st.hours = null;
    engine.resize(); // the engine's own field of view
    i.enabled = inputWas; i.keys.clear();
    i.consumeLook(); i.consumeZoom(); i.consumeJump(); i.consumeBike(); i.consumeHorse?.(); i.consumeTalk(); i.consumeClick();
    uiRoot.classList.remove('photo-on'); document.documentElement.classList.remove('photo-on', 'photo-names');
    root.hidden = true; toastEl.hidden = true;
  }
  /** Every key event while photo mode is open comes here first (capture phase, see boot.js). */
  function onKey(e) {
    if (e.type === 'keyup') { keys.delete(e.code); return; }
    e.stopImmediatePropagation(); // the game and the hidden HUD see no key presses
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (sheet) { if (e.code === 'Escape') { e.preventDefault(); closeSheet(); } return; }
    const t = e.target, onButton = t && t.tagName === 'BUTTON' && root.contains(t), onSlider = t === slider;
    if (onSlider && /^(Arrow|Home|End|Page)/.test(e.code)) return; // the slider's own keys
    switch (e.code) {
      case 'Escape': case 'KeyP': e.preventDefault(); if (!e.repeat) exit(); return;
      case 'Enter': case 'Space': if (onButton) return; e.preventDefault(); if (!e.repeat) shoot(); return;
      case 'BracketLeft': case 'BracketRight': {
        e.preventDefault();
        st.hours = (nowHours() + (e.code === 'BracketLeft' ? -0.25 : 0.25) + 24) % 24;
        engine.atmosphere.setTimeOverride(st.hours); syncTime(); return;
      }
      case 'KeyF': e.preventDefault(); if (!e.repeat) flip(); return;
      case 'Tab': case 'F5': case 'F11': case 'F12': return;
      default: keys.add(e.code); if (/^(Key[WASDQE]|Arrow|Equal|Minus|Numpad(Add|Subtract))/.test(e.code)) e.preventDefault();
    }
  }
  addEventListener('blur', release);

  return {
    get active() { return st.active; },
    get state() { return { ...st, place, sheet: !!sheet, pos: fixed.pos.toArray(), look: fixed.look.toArray() }; },
    enter, exit, onKey, shoot, capture, link, closeSheet, flip,
    set(o) { Object.assign(st, o); if (o.hours !== undefined) engine.atmosphere.setTimeOverride(o.hours ?? engine.timeOverride); if (o.pos) fixed.pos.fromArray(o.pos); syncToggles(); syncTime(); aim(); cam.position.copy(fixed.pos); cam.lookAt(fixed.look); }, // tooling
  };
}
