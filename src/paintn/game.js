// Paint the N, the painting itself: a one-thumb game on a 2D canvas. You look straight at the letter on the hill and
// sweep a brush over its faded patches. What makes it a game:
//   - the bucket runs out by the distance the brush travels, wherever it travels: strokes off the letter, over a
//     patch that is already fresh, or over your own wet paint are wasted;
//   - a steady stroke lays a full coat, a fast one goes thin and needs a second pass;
//   - the clock runs (80 s).
// A perfect bucket covers two thirds of the letter. The result is 12 numbers (how much of each patch this coat
// covered), which server/paintn checks against the same rules (server/paintn/rules.js).
import {
  PATCHES, GOAL, GRID_W, GRID_H, CELL_PATCH, CELLS, BUCKET_CELLS, BRUSH_R, FULL_SPEED, gainsFromCover, freshness,
} from '../../server/paintn/rules.js';
import { patchPolys } from './hill.js';

export const ROUND_S = 80;
const CAPACITY = BUCKET_CELLS * 0.97; // a little under the server's bucket: an honest best round always passes
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const rgb = (h) => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const css = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;

// The paint model without any drawing (also driven by tests): strokes in grid cells, coats, the bucket.
export function createPaintModel(levels) {
  const coat = new Float32Array(GRID_W * GRID_H);  // dry coats of finished strokes, 0..1 per cell
  const cur = new Float32Array(GRID_W * GRID_H);   // the stroke in progress
  const spill = new Float32Array(GRID_W * GRID_H); // paint that landed off the letter
  const full = levels.map((v) => v >= GOAL);       // patches that are fresh already: paint there is wasted
  const m = {
    coat, cur, spill, full, bucket: CAPACITY, used: 0, last: null, speed: 0, thin: false, off: false, dirty: true,
    get left() { return Math.max(0, m.bucket / CAPACITY); },
    down(x, y) {
      if (m.bucket <= 0) return;
      m.last = { x, y }; m.speed = 0;
      spend(Math.PI * BRUSH_R * BRUSH_R);
      stamp(x, y, 1);
    },
    // move to (x, y) in dt seconds; returns false when the bucket is empty
    move(x, y, dt) {
      if (!m.last || m.bucket <= 0) return false;
      let dx = x - m.last.x, dy = y - m.last.y, ds = Math.hypot(dx, dy);
      if (ds < 0.02) return true;
      const v = ds / Math.max(dt, 1 / 240);
      m.speed = m.speed ? m.speed * 0.6 + v * 0.4 : v;
      const dep = Math.max(0.3, Math.min(1, FULL_SPEED / m.speed));
      m.thin = dep < 0.62;
      const can = m.bucket / (2 * BRUSH_R);
      if (ds > can) { dx *= can / ds; dy *= can / ds; ds = can; }
      const steps = Math.max(1, Math.ceil(ds / 0.5));
      for (let i = 1; i <= steps; i++) stamp(m.last.x + (dx * i) / steps, m.last.y + (dy * i) / steps, dep);
      m.last = { x: m.last.x + dx, y: m.last.y + dy };
      spend(2 * BRUSH_R * ds);
      return m.bucket > 0;
    },
    up() {
      if (!m.last) return;
      for (let i = 0; i < coat.length; i++) if (cur[i] > 0) { coat[i] = Math.min(1, coat[i] + cur[i]); cur[i] = 0; }
      m.last = null; m.thin = false; m.off = false; m.dirty = true;
    },
    at(i) { return Math.min(1, coat[i] + cur[i]); },
    // cells of each patch this round covered, never more than one bucket in total
    cover() {
      const c = new Array(PATCHES).fill(0);
      for (let i = 0; i < coat.length; i++) { const p = CELL_PATCH[i]; if (p >= 0 && !full[p]) c[p] += Math.min(1, coat[i] + cur[i]); }
      const sum = c.reduce((a, b) => a + b, 0);
      const max = BUCKET_CELLS * 0.995;
      return sum > max ? c.map((v) => (v * max) / sum) : c;
    },
    gains() { return gainsFromCover(m.cover()); },
    efficiency() { return m.used > 0 ? Math.min(1, m.cover().reduce((a, b) => a + b, 0) / m.used) : 0; },
  };
  function spend(n) { n = Math.min(n, m.bucket); m.bucket -= n; m.used += n; if (m.bucket < 0.5) m.bucket = 0; }
  function stamp(cx, cy, dep) {
    const r2 = BRUSH_R * BRUSH_R;
    let on = 0, offN = 0;
    for (let j = Math.max(0, Math.floor(cy - BRUSH_R)); j <= Math.min(GRID_H - 1, Math.ceil(cy + BRUSH_R)); j++) {
      for (let i = Math.max(0, Math.floor(cx - BRUSH_R)); i <= Math.min(GRID_W - 1, Math.ceil(cx + BRUSH_R)); i++) {
        const ddx = i + 0.5 - cx, ddy = j + 0.5 - cy;
        if (ddx * ddx + ddy * ddy > r2) continue;
        const k = j * GRID_W + i, p = CELL_PATCH[k];
        if (p >= 0 && !full[p]) { if (dep > cur[k]) cur[k] = dep; on++; } else { if (p < 0 && dep * 0.8 > spill[k]) spill[k] = dep * 0.8; offN++; }
      }
    }
    m.off = offN > on;
    m.dirty = true;
  }
  return m;
}

// opts: { patches, mode: 'shared'|'local', counts, why, palette, onFinish(gains) -> Promise<{counted, added, why}>,
//         today() -> { percent, painters, fresh }, onClose() }
export function openGame(opts) {
  const P = opts.palette || {};
  const levels = opts.patches.slice();
  const model = createPaintModel(levels);
  const hill = mix(rgb(P.dirt ?? 0xb68d65), rgb(P.grassDry ?? 0xc9b478), 0.5);
  const sage = rgb(P.sage ?? 0x7f937a);
  const fresh = [246, 243, 236], wet = [255, 255, 255];
  const faded = mix(hill, fresh, 0.26);
  const polys = patchPolys();

  const root = el('div', 'paintn-game');
  const canvas = el('canvas', 'paintn-canvas');
  const bar = el('div', 'paintn-bar');
  const title = el('div', 'paintn-title', 'Paint the N');
  const modeLine = el('div', 'paintn-mode', opts.mode === 'shared'
    ? (opts.counts ? 'Today’s N, shared with everyone on campus' : 'Practice round: this coat will not be counted')
    : 'Offline: this N is only on your device');
  const head = el('div', 'paintn-head'); head.append(title, modeLine);
  const gauges = el('div', 'paintn-gauges');
  const bucketBox = el('div', 'paintn-bucket'); const bucketFill = el('div', 'paintn-bucket-fill'); const bucketLab = el('div', 'paintn-bucket-lab', 'Bucket');
  bucketBox.append(bucketFill, bucketLab);
  const clock = el('div', 'paintn-clock', '1:20');
  const done = el('button', 'paintn-btn paintn-done', 'Done'); done.type = 'button';
  gauges.append(bucketBox, clock, done);
  bar.append(head, gauges);
  const hint = el('div', 'paintn-hint');
  const card = el('div', 'paintn-card allow-scroll'); // .allow-scroll: src/ui/touch.js lets a tall card scroll on short screens
  root.append(canvas, bar, hint, card);
  const dockResult = opts.dockPhoneResult === true; // @october

  // a phone short of memory can refuse another 2D canvas: say so before anything is on screen (the caller restores the campus)
  const g = canvas.getContext('2d');
  const img = document.createElement('canvas'); img.width = GRID_W; img.height = GRID_H;
  const ig = img.getContext('2d');
  if (!g || !ig) throw new Error('paintn: no 2D canvas');
  document.body.appendChild(root);
  const data = ig.createImageData(GRID_W, GRID_H);
  let W = 0, H = 0, dpr = 1, rect = { x: 0, y: 0, s: 1 }, back = null;
  let phase = 'ready', tLeft = ROUND_S, lastT = performance.now(), raf = 0, closed = false, pointer = null, brush = null, hintT = 0;

  opts.bindKeyboardBrush?.(model, (x, y) => { brush = { x: rect.x + x * rect.s, y: rect.y + y * rect.s }; }, () => !!pointer); // @october
  function layout() {
    W = root.clientWidth; H = root.clientHeight; dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    const top = bar.offsetHeight + 14, pad = W < 520 ? 22 : 40, bottom = 26;
    const s = Math.max(2, Math.min((W - 2 * pad) / GRID_W, (H - top - bottom) / GRID_H));
    rect = { s, x: (W - GRID_W * s) / 2, y: top + (H - top - bottom - GRID_H * s) / 2 };
    if (dockResult) dockLetter(top, pad); // @october
    // the hillside, drawn once: slope shading and scattered brush
    model.dirty = true;
    back = document.createElement('canvas'); back.width = Math.max(1, Math.round(W / 2)); back.height = Math.max(1, Math.round(H / 2));
    const b = back.getContext('2d');
    if (!b) { back = null; return; } // no hillside picture: a plain slope colour is drawn instead
    const gr = b.createLinearGradient(0, 0, 0, back.height);
    gr.addColorStop(0, css(mix(hill, [255, 255, 255], 0.1))); gr.addColorStop(1, css(mix(hill, [60, 50, 40], 0.22)));
    b.fillStyle = gr; b.fillRect(0, 0, back.width, back.height);
    let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 520; i++) {
      const x = rnd() * back.width, y = rnd() * back.height, r = 1.5 + rnd() * 4.5;
      b.fillStyle = css(mix(sage, [50, 60, 45], rnd() * 0.5), 0.3 + rnd() * 0.35);
      b.beginPath(); b.ellipse(x, y, r * 1.5, r, 0, 0, 7); b.fill();
    }
    model.dirty = true;
  }

  // portrait phones: the result card sits at the bottom (src/year/screens/october.css), the letter fits above it // @october
  function dockLetter(top, pad) { // @october
    const on = phase === 'over' && card.classList.contains('show') && W <= 700 && H > W; // @october
    root.classList.toggle('yr-oct-docked', on); // @october
    if (!on) return; // @october
    const cardTop = Number(card.offsetTop) || H - (Number(card.offsetHeight) || 0) - 12; // @october
    const bottom = Math.max(26, H - cardTop + 14); // @october
    const s = Math.max(2, Math.min((W - 2 * pad) / GRID_W, (H - top - bottom) / GRID_H)); // @october
    rect = { s, x: (W - GRID_W * s) / 2, y: top + (H - top - bottom - GRID_H * s) / 2 }; // @october
  } // @october
  function path(poly) {
    g.beginPath();
    poly.forEach(([u, v], i) => { const x = rect.x + u * GRID_W * rect.s, y = rect.y + (1 - v) * GRID_H * rect.s; if (i) g.lineTo(x, y); else g.moveTo(x, y); });
    g.closePath();
  }
  function letterPath() {
    g.beginPath();
    const X = (u) => rect.x + u * GRID_W * rect.s, Y = (v) => rect.y + (1 - v) * GRID_H * rect.s;
    for (const q of polys) { q.forEach(([u, v], i) => (i ? g.lineTo(X(u), Y(v)) : g.moveTo(X(u), Y(v)))); g.closePath(); }
  }

  function paintImage() {
    const d = data.data;
    for (let k = 0; k < GRID_W * GRID_H; k++) {
      const p = CELL_PATCH[k], o = k * 4;
      if (p < 0) { const a = model.spill[k]; d[o] = d[o + 1] = d[o + 2] = 250; d[o + 3] = a * 215; continue; }
      const grain = 0.93 + 0.07 * (((k * 2654435761) >>> 24) / 255);
      const base = mix(faded, fresh, Math.pow(Math.min(1, levels[p] / GOAL), 0.8));
      const c = mix(base, wet, model.at(k) * 0.96);
      const gk = 1 - (1 - grain) * (1 - model.at(k) * 0.7);
      d[o] = c[0] * gk; d[o + 1] = c[1] * gk; d[o + 2] = c[2] * gk; d[o + 3] = 255;
    }
    ig.putImageData(data, 0, 0);
    model.dirty = false;
  }

  function draw() {
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.imageSmoothingEnabled = true;
    if (back) g.drawImage(back, 0, 0, W, H); else { g.fillStyle = css(hill); g.fillRect(0, 0, W, H); }
    if (model.dirty) paintImage();
    const lw = GRID_W * rect.s, lh = GRID_H * rect.s;
    // a soft shadow under the letter so it sits on the slope
    g.save(); g.translate(3, 5); letterPath(); g.fillStyle = 'rgba(40,30,20,.22)'; g.fill(); g.restore();
    g.drawImage(img, rect.x, rect.y, lw, lh); // spills and the soft edge
    g.save(); letterPath(); g.clip();
    g.fillStyle = css(faded); g.fillRect(rect.x, rect.y, lw, lh);
    g.drawImage(img, rect.x, rect.y, lw, lh);
    g.restore();
    g.lineJoin = 'round';
    for (let p = 0; p < PATCHES; p++) { // patch seams, and a tick on patches that are fresh for today
      path(polys[p]); g.lineWidth = 1; g.strokeStyle = 'rgba(70,58,44,.28)'; g.stroke();
      if (model.full[p]) {
        const q = polys[p]; let cx = 0, cy = 0; for (const [u, v] of q) { cx += u; cy += v; } cx /= q.length; cy /= q.length;
        const x = rect.x + cx * lw, y = rect.y + (1 - cy) * lh, r = Math.max(5, rect.s * 1.4);
        g.beginPath(); g.moveTo(x - r, y); g.lineTo(x - r * 0.3, y + r * 0.7); g.lineTo(x + r, y - r * 0.7);
        g.lineWidth = Math.max(2, rect.s * 0.45); g.strokeStyle = 'rgba(60,130,80,.75)'; g.lineCap = 'round'; g.stroke();
      }
    }
    if (brush && phase === 'play') {
      g.beginPath(); g.arc(brush.x, brush.y, BRUSH_R * rect.s, 0, 7);
      g.fillStyle = 'rgba(255,255,255,.35)'; g.fill(); g.lineWidth = 2; g.strokeStyle = model.thin ? 'rgba(255,196,84,.95)' : 'rgba(255,255,255,.95)'; g.stroke();
    }
  }

  function setHint(text, ms = 900) { if (hint.textContent !== text) hint.textContent = text; hint.classList.add('show'); hintT = ms; }
  function frame(t) {
    if (closed) return;
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.1, (t - lastT) / 1000); lastT = t;
    if (phase === 'play') {
      tLeft -= dt;
      if (pointer && model.last) { if (model.thin) setHint('Too fast: the coat goes thin'); else if (model.off) setHint('Off the letter: that paint is wasted'); }
      if (tLeft <= 0 || model.bucket <= 0) finish(model.bucket <= 0 ? 'The bucket is empty' : 'Time is up');
    }
    if (hintT > 0) { hintT -= dt * 1000; if (hintT <= 0) hint.classList.remove('show'); }
    const s = Math.max(0, Math.ceil(tLeft));
    clock.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    clock.classList.toggle('low', phase === 'play' && tLeft < 10);
    bucketFill.style.transform = `scaleX(${model.left.toFixed(3)})`;
    bucketBox.classList.toggle('low', model.left < 0.2);
    draw();
  }

  // ---- input: one pointer paints
  const cell = (e) => { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left - rect.x) / rect.s, y: (e.clientY - r.top - rect.y) / rect.s, sx: e.clientX - r.left, sy: e.clientY - r.top }; };
  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (phase !== 'play' || pointer) return;
    try { canvas.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }
    const c = cell(e);
    pointer = { id: e.pointerId, t: e.timeStamp };
    brush = { x: c.sx, y: c.sy };
    model.down(c.x, c.y);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!pointer || e.pointerId !== pointer.id || phase !== 'play') return;
    e.preventDefault();
    const got = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
    const evs = got.length ? got : [e];
    // the time since the last move event, shared evenly by the points it carries (their own stamps can be equal or zero)
    let span = (e.timeStamp - pointer.t) / 1000;
    if (!(span > 0.001)) span = 1 / 60;
    pointer.t = e.timeStamp;
    for (const ev of evs) {
      const c = cell(ev);
      brush = { x: c.sx, y: c.sy };
      model.move(c.x, c.y, span / evs.length);
    }
  });
  const lift = (e) => { if (pointer && e.pointerId === pointer.id) { pointer = null; brush = null; model.up(); } };
  canvas.addEventListener('pointerup', lift);
  canvas.addEventListener('pointercancel', lift);
  canvas.addEventListener('lostpointercapture', lift); // the capture can be taken away without an up or a cancel
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  done.addEventListener('click', () => { if (phase === 'play') finish('Brush down'); });

  // ---- cards
  function showCard(nodes) { card.replaceChildren(...nodes); card.classList.add('show'); }
  function intro() {
    const b = el('button', 'paintn-btn paintn-primary', 'Start painting'); b.type = 'button';
    b.addEventListener('click', () => { card.classList.remove('show'); phase = 'play'; lastT = performance.now(); });
    const back = el('button', 'paintn-btn', 'Not now'); back.type = 'button';
    back.addEventListener('click', close); // the round is simply never finished
    const why = opts.mode === 'shared' && !opts.counts
      ? (opts.why === 'cap' ? 'You have used today’s buckets, so this round is practice. Come back tomorrow for a new N.'
        : opts.why === 'far' ? 'The server has not seen you at the trailhead yet, so this round is practice.'
          : 'The shared N cannot be reached right now, so this round is practice.')
      : null;
    showCard([
      el('div', 'paintn-card-title', 'Paint the N'),
      el('p', 'paintn-card-text', 'Sweep the brush over the faded patches. Steady strokes lay a full coat; fast ones go thin. Paint that lands off the letter is wasted, and the bucket runs out.'),
      ...(opts.keyboardHint ? [el('p', 'paintn-card-note', opts.keyboardHint)] : []), // @october
      ...(why ? [el('p', 'paintn-card-note', why)] : []),
      ...(opts.mode === 'local' ? [el('p', 'paintn-card-note', 'You are offline: this N is only on your device.')] : []),
      b, back,
    ]);
    setTimeout(() => b.focus?.({ preventScroll: true }), 30);
  }
  async function finish(reason) {
    if (phase !== 'play') return;
    phase = 'over'; pointer = null; brush = null; model.up();
    const gains = model.gains();
    const eff = Math.round(model.efficiency() * 100);
    const mine = Math.round((freshness(levels.map((v, i) => Math.min(GOAL, v + gains[i]))) - freshness(levels)) * 100);
    showCard([el('div', 'paintn-card-title', reason), el('p', 'paintn-card-text', 'Carrying the bucket back down…')]);
    if (dockResult) layout(); // @october
    let res = null;
    try { res = await opts.onFinish(gains); } catch (e) { console.error('[paintn]', e); }
    if (closed) return;
    const lines = [];
    if (res?.counted) {
      const pct = Math.max(Math.round((res.added || 0) * 100), 0);
      lines.push(el('div', 'paintn-big', `+${pct}%`));
      if (pct > 0 || !res.capped) lines.push(el('p', 'paintn-card-text', pct > 0 ? 'of today’s N is your coat.' : (mine > 0 ? 'Those patches were finished while you painted.' : 'No paint reached the faded patches this time.')));
      if (res.capped) lines.push(el('p', 'paintn-card-note', 'Your network has painted its share of today’s N. The rest is for others.'));
    } else {
      lines.push(el('p', 'paintn-card-note', res?.why === 'cap' ? 'Practice round: today’s buckets were already used.'
        : res?.why === 'far' ? 'The server did not see you at the trailhead, so this coat was not counted.'
          : res?.why === 'new_day' ? 'Midnight passed while you painted: there is a new N to paint.'
            : 'The shared N could not be reached, so this coat was not counted.'));
    }
    if (model.used > 5) lines.push(el('p', 'paintn-card-text', `${eff}% of your bucket landed where it was needed.`));
    const td = opts.today?.();
    if (td) {
      lines.push(el('p', 'paintn-card-today', opts.mode === 'local' ? `Your N is ${td.percent}% fresh today. Offline: only on your device.`
        : td.fresh ? `The N is fresh today${td.painters ? `, ${td.painters} ${td.painters === 1 ? 'painter' : 'painters'} so far` : ''}.`
          : `Today’s N is ${td.percent}% fresh${td.painters ? `, ${td.painters} ${td.painters === 1 ? 'painter' : 'painters'} so far` : ''}.`));
    }
    const b = el('button', 'paintn-btn paintn-primary', 'Back to campus'); b.type = 'button';
    b.addEventListener('click', close);
    showCard([el('div', 'paintn-card-title', reason), ...lines, b]);
    if (dockResult) layout(); // @october
    setTimeout(() => b.focus?.({ preventScroll: true }), 30);
  }
  function close() {
    if (closed) return;
    closed = true;
    cancelAnimationFrame(raf);
    removeEventListener('resize', layout);
    root.remove();
    opts.onClose?.();
  }

  addEventListener('resize', layout);
  try {
    layout();
    intro();
  } catch (e) { // nothing half-built stays on top of the campus
    closed = true; removeEventListener('resize', layout); root.remove();
    throw e;
  }
  raf = requestAnimationFrame(frame);
  return { root, model, close, get phase() { return phase; }, finish };
}
