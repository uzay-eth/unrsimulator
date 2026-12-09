// Full-screen map with pan/zoom, place labels and the search panel.
import { h, clamp, isolateKeys, norm } from './util.js';
import { ICONS } from './icons.js';
import { drawMap, drawFullMapQuest, drawFullMapGolem, LAND, OUTSIDE } from './mapdraw.js';
import { createSearch } from './search.js';
import { kindLabel, kindColor } from './places.js';
import { remotePlayers, playersSig } from './netutil.js';
import { DEPARTMENTS } from '../../shared/academics.js';

/** Initial map zoom: phones get a tighter campus-focused frame; desktop stays balanced on the campus. */
export function defaultMapScale(W, H, isMobile) {
  if (W < 700 || isMobile) return clamp(Math.min(W, H) / 360, 0.95, 1.35);
  return clamp(Math.min(W, H) / 700, 0.4, 2);
}

const DEPT_PLACE_NAMES = new Set(DEPARTMENTS.flatMap((d) => [d.place, d.building].filter(Boolean)).map((n) => norm(n)));
const DEPT_REFS = new Set(DEPARTMENTS.map((d) => d.buildingRef).filter(Boolean));

export function createFullMap(api, model, { places, onPick, onClose }) {
  const guideApi = () => {
    const gApi = api.guide || (api.questGuide?.guideEnabled ? api.questGuide : null);
    return (gApi && typeof gApi.setPin === 'function') ? gApi : null;
  };
  const root = h('div', 'fullmap');
  root.hidden = true;
  const side = h('div', 'fm-side');
  const head = h('div', 'fm-head');
  const title = h('div', 'fm-title', 'Map');
  const closeBtn = h('button', 'icon-btn fm-close'); closeBtn.type = 'button'; closeBtn.innerHTML = ICONS.close; closeBtn.setAttribute('aria-label', 'Close map');
  head.append(title, closeBtn);
  const hint = h('div', 'fm-hint', api.isMobile ? 'Tap a place on the map, or search. Pinch to zoom.' : 'Click a place or search. Scroll to zoom, drag to pan. Esc closes.');
  // campus-first partitioning for the side panel (quick win #9): the ctx is rebuilt on every refresh so a
  // changed active quest re-pins the top entry; department buildings (incl. John Tulloch Business Building,
  // just south of the campus polygon) count as campus even outside it
  function mapPartition() {
    const guide = api.questGuide?.get?.() || null;
    const activeQ = api.questGuide?.getActiveQuest?.() || null;
    const activeQuestPlace = guide && Number.isFinite(guide.x) && Number.isFinite(guide.z)
      ? {
        name: activeQ?.place || guide.place || guide.label || guide.title || '',
        names: [activeQ?.place, guide.place, guide.label, guide.title].filter(Boolean),
        ref: guide.ref || null,
        x: guide.x,
        z: guide.z,
      }
      : null;
    return {
      campusPoly: model.campus,
      buildingsById: model.byId,
      departmentPlaces: DEPT_PLACE_NAMES,
      departmentRefs: DEPT_REFS,
      activeQuestPlace,
    };
  }
  // the place list is live (src/main.js assigns api.places; features such as the professors push into the same array
  // after this map was built): the search is rebuilt when its length changes, so late entries search from the first
  // open after they were added
  let search = null, searchPlacesLen = -1;
  function ensureSearch() {
    const len = (places || []).length;
    if (search && searchPlacesLen === len) return search;
    search?.el?.remove();
    search = createSearch({
      places, limit: api.isMobile ? 40 : 80, showAll: true, className: 'search-panel', placeholder: 'Search buildings and places',
      groupOffCampus: true, partition: mapPartition,
      onPick: (p) => onPick(p),
      onActive: (p) => selectPlace(p, true),
      canMark: () => !!guideApi(),
      onMark: (p) => markTarget(p, true),
      onEscape: () => onClose(),
    });
    side.insertBefore(search.el, hint);
    isolateKeys(search.input);
    searchPlacesLen = len;
    return search;
  }
  side.append(head, hint);
  ensureSearch();

  const stage = h('div', 'fm-stage');
  const canvas = h('canvas', 'fm-canvas');
  const tools = h('div', 'fm-tools');
  const mkTool = (icon, label, fn) => { const b = h('button', 'icon-btn'); b.type = 'button'; b.innerHTML = icon; b.setAttribute('aria-label', label); b.title = label; b.addEventListener('click', () => { fn(); b.blur(); }); return b; };
  tools.append(mkTool(ICONS.plus, 'Zoom in', () => zoomAt(W / 2, H / 2, 1.6)), mkTool(ICONS.minus, 'Zoom out', () => zoomAt(W / 2, H / 2, 1 / 1.6)), mkTool(ICONS.locate, 'Centre on me', () => centreOnPlayer()));

  const targetBar = h('div', 'fm-target-bar'); targetBar.hidden = true;
  const targetDot = h('span', 'fm-target-dot');
  const targetText = h('span', 'fm-target-text');
  const targetClear = h('button', 'btn btn-sm fm-target-clear', 'Clear'); targetClear.type = 'button';
  targetBar.append(targetDot, targetText, targetClear);

  const pick = h('div', 'fm-pick'); pick.hidden = true;
  const pickName = h('div', 'fm-pick-name'); const pickKind = h('div', 'fm-pick-kind');
  const pickText = h('div', 'fm-pick-text'); pickText.append(pickName, pickKind);
  const pickActs = h('div', 'fm-pick-acts');
  const pickMark = h('button', 'btn btn-primary btn-sm fm-mark', 'Set target'); pickMark.type = 'button'; pickMark.hidden = true;
  const pickGo = h('button', 'btn btn-primary btn-sm fm-go', 'Go there'); pickGo.type = 'button';
  pickActs.append(pickMark, pickGo);
  pick.append(pickText, pickActs);
  // the same pulse as on the minimap, around the quest star (or the player's own pin) on this map
  const pulse = h('i', 'fm-pulse'); pulse.hidden = true; pulse.setAttribute('aria-hidden', 'true');
  pulse.append(h('i', 'minimap-pulse-ring'));
  stage.append(canvas, pulse, tools, targetBar, pick);
  root.append(stage, side);
  closeBtn.addEventListener('click', () => onClose());
  targetClear.addEventListener('click', () => {
    guideApi()?.clearPin?.();
    syncTargetUi();
    dirty = true;
  });

  const g = canvas.getContext('2d');
  let W = 0, H = 0, dpr = 1;
  const view = { cx: 0, cz: 0, s: 0.6 };
  let anim = null, dirty = true, running = false, selected = null, lastPX = NaN, lastPZ = NaN, lastPH = NaN, lastSig = 0, lastOthersT = 0, lastGuide = '', lastMm = '';
  const bounds = model.bounds;

  // label priority: bigger buildings first, then points of interest. The list is re-read when `places` grows (the
  // professors are pushed into api.places after this map was built), so they get a dot, a label and a tap like any place
  const computeLabelled = () => (places || []).filter((p) => p && p.name).map((p) => {
    const b = p.ref && model.byId.get(p.ref);
    return { p, imp: b ? b.area : p.kind === 'poi' ? 400 : p.kind === 'building' ? 50 : 150 };
  }).sort((a, b) => b.imp - a.imp);
  let labelled = computeLabelled();
  let placeByRef = new Map((places || []).filter((p) => p && p.ref).map((p) => [p.ref, p]));
  let placesLen = (places || []).length;
  function syncPlaces() {
    const len = (places || []).length;
    if (len === placesLen) return;
    placesLen = len;
    labelled = computeLabelled();
    placeByRef = new Map((places || []).filter((p) => p && p.ref).map((p) => [p.ref, p]));
  }

  function pointInRing(x, z, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], zi = ring[i][1], xj = ring[j][0], zj = ring[j][1];
      if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
    }
    return inside;
  }

  function buildingAt(wx, wz) {
    const list = model.buildings || [];
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (wx < b.bb[0] || wx > b.bb[2] || wz < b.bb[1] || wz > b.bb[3]) continue;
      if (!pointInRing(wx, wz, b.fp)) continue;
      if (b.holes?.length && b.holes.some((hRing) => hRing.length > 2 && pointInRing(wx, wz, hRing))) continue;
      return b;
    }
    return null;
  }

  function matchesPin(pin, p) {
    if (!pin || !p || !Number.isFinite(p.x) || !Number.isFinite(p.z)) return false;
    if (pin.ref && p.ref && pin.ref === p.ref) return true;
    return Math.hypot(pin.x - p.x, pin.z - p.z) < 4;
  }

  function syncTargetUi() {
    const gApi = guideApi();
    const pin = gApi?.getPin?.() || null;
    if (pin) {
      const pl = api.getPlayer?.();
      const d = pl && Number.isFinite(pl.x) && Number.isFinite(pl.z) ? ` · ${Math.round(Math.hypot(pin.x - pl.x, pin.z - pl.z))} m` : '';
      targetText.textContent = `Target: ${pin.label || pin.title}${d}`;
      targetBar.hidden = false;
    } else {
      targetBar.hidden = true;
    }
    if (selected && gApi) {
      const isMarked = matchesPin(pin, selected);
      pickMark.hidden = false;
      pickMark.textContent = isMarked ? 'Clear target' : 'Set target';
      pickMark.classList.toggle('btn-primary', !isMarked);
      pickGo.classList.toggle('btn-primary', false);
      pickGo.hidden = !!selected.isSpot;
    } else {
      pickMark.hidden = true;
      pickGo.classList.toggle('btn-primary', true);
      pickGo.hidden = false;
    }
  }

  function markTarget(p, fly = false) {
    const gApi = guideApi();
    if (!gApi || !p) return;
    const curPin = gApi.getPin?.() || null;
    if (matchesPin(curPin, p)) {
      gApi.clearPin();
    } else {
      gApi.setPin({ name: p.name, x: p.x, z: p.z, ref: p.ref || null });
      if (fly) flyTo(p.x, p.z, Math.max(view.s, defaultScale()));
    }
    if (api.isMobile) search.blur();
    selected = p;
    selectPlace(p, false);
    dirty = true;
  }

  function minScale() { return Math.max(0.04, Math.min(W / (bounds.maxX - bounds.minX), H / (bounds.maxZ - bounds.minZ)) * 0.9); }
  function resize() {
    const r = stage.getBoundingClientRect();
    if (!r.width) return;
    W = r.width; H = r.height; dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    view.s = clamp(view.s, minScale(), 8);
    dirty = true;
  }
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(resize).observe(stage);

  const toScreen = (x, z) => [(x - view.cx) * view.s + W / 2, (z - view.cz) * view.s + H / 2];
  const toWorld = (sx, sy) => [(sx - W / 2) / view.s + view.cx, (sy - H / 2) / view.s + view.cz];

  function zoomAt(sx, sy, f) {
    const s2 = clamp(view.s * f, minScale(), 8);
    const wx = (sx - W / 2) / view.s + view.cx, wz = (sy - H / 2) / view.s + view.cz;
    view.s = s2; view.cx = wx - (sx - W / 2) / s2; view.cz = wz - (sy - H / 2) / s2;
    anim = null; dirty = true;
  }
  function flyTo(cx, cz, s) { anim = { cx, cz, s: s == null ? view.s : clamp(s, minScale(), 8) }; dirty = true; }
  function centreOnPlayer() { const p = api.getPlayer(); if (p) flyTo(p.x, p.z, Math.max(view.s, defaultScale())); }
  function defaultScale() { return defaultMapScale(W, H, api.isMobile); }

  function selectPlace(p, fly) {
    selected = p; dirty = true;
    if (p) {
      const pl = api.getPlayer?.();
      const d = guideApi() && pl && Number.isFinite(pl.x) && Number.isFinite(pl.z)
        ? ` · ${Math.round(Math.hypot(p.x - pl.x, p.z - pl.z))} m`
        : '';
      pick.hidden = false; pickName.textContent = p.name;
      pickKind.textContent = (p.isSpot ? 'Map spot' : kindLabel(p.kind)) + d;
      pickGo.onclick = () => onPick(p);
      pickMark.onclick = () => markTarget(p, false);
      if (fly) flyTo(p.x, p.z, Math.max(view.s, defaultScale()));
    } else pick.hidden = true;
    syncTargetUi();
  }

  // ---- drawing
  function draw() {
    if (!W) return;
    syncPlaces();
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = OUTSIDE; g.fillRect(0, 0, W, H);
    const s = view.s;
    g.save();
    g.translate(W / 2, H / 2); g.scale(s, s); g.translate(-view.cx, -view.cz);
    g.fillStyle = LAND; g.fillRect(bounds.minX, bounds.minZ, bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ);
    drawMap(g, model, { pxPerM: s, view: { minX: view.cx - W / 2 / s, maxX: view.cx + W / 2 / s, minZ: view.cz - H / 2 / s, maxZ: view.cz + H / 2 / s } });
    g.restore();

    // place dots and labels (screen space, greedy collision)
    const small = W < 700;
    const showDots = s >= 0.12, showLabels = s >= (small ? 0.4 : 0.32);
    const labelFont = (small ? '600 11px' : '600 12px') + ' system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    const taken = [];
    const overlaps = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

    // scale bar geometry, computed BEFORE any label layout so its exact rect reserves its space: professor
    // labels, place labels (via `taken`) and remote-player labels (via `seen`) all check it (quick win #9)
    const nice = [10, 20, 50, 100, 200, 500, 1000]; let len = nice[0];
    for (const n of nice) if (n * s <= 130) len = n;
    const bx = 16, by = H - 16, bw = len * s;
    g.font = '600 11px system-ui, sans-serif';
    const lab = len >= 1000 ? '1 km' : len + ' m';
    const labW = g.measureText(lab).width;
    const scaleRect = [bx - 8, by - 18, bx + bw + labW + 16, by + 8];
    taken.push(scaleRect);

    // Pre-lay out professor errand markers (api.minimapMarkers) BEFORE ordinary building labels so professor badges
    // and labels win collision checks — any colliding building label (e.g. Davidson, Journalism) steps aside cleanly.
    const mm = api.minimapMarkers?.list?.() || null;
    const profDraw = [];
    if (mm && mm.length && showDots) {
      const r = small ? 8 : 10;
      const badgeRects = [];
      for (const m of mm) {
        if (!m || !Number.isFinite(m.x) || !Number.isFinite(m.z)) continue;
        const [x, z] = toScreen(m.x, m.z);
        if (x < -30 || z < -30 || x > W + 30 || z > H + 30) continue;
        const br = [x - r - 1, z - r - 1, x + r + 1, z + r + 1];
        badgeRects.push(br);
        taken.push(br);
        profDraw.push({ m, x, z, r, label: null });
      }
      if (showLabels) {
        g.font = labelFont;
        const profLabels = [];
        for (let i = 0; i < profDraw.length; i++) {
          const item = profDraw[i];
          const { m, x, z, r } = item;
          if (!m.label) continue;
          const text = `${m.label}${m.role ? ' — ' + String(m.role).replace(/^Professor · /, '') : ''}`;
          const tw = g.measureText(text).width;
          const rightX = x + r + 4;
          const leftX = x - r - 4 - tw;
          const rightRect = [rightX - 2, z - 7.5, rightX + tw + 3, z + 7.5];
          const leftRect = [leftX - 2, z - 7.5, leftX + tw + 3, z + 7.5];
          const blocked = (rect) =>
            badgeRects.some((br, j) => j !== i && overlaps(rect, br)) ||
            profLabels.some((lr) => overlaps(rect, lr)) ||
            overlaps(rect, scaleRect);
          let chosen = null;
          if (rightX + tw <= W - 6 && !blocked(rightRect)) chosen = { text, lx: rightX, rect: rightRect };
          else if (leftX >= 6 && !blocked(leftRect)) chosen = { text, lx: leftX, rect: leftRect };
          else if (!blocked(rightRect)) chosen = { text, lx: rightX, rect: rightRect };
          else if (!blocked(leftRect)) chosen = { text, lx: leftX, rect: leftRect };
          if (chosen) {
            profLabels.push(chosen.rect);
            taken.push(chosen.rect);
            item.label = chosen;
          }
        }
      }
    }

    if (showDots) {
      g.font = labelFont;
      g.textAlign = 'left'; g.textBaseline = 'middle'; g.lineJoin = 'round';
      for (const { p } of labelled) {
        // professor & Quad attraction places are drawn by the marker block below: skipping them here avoids double labels
        if ((p.profId || p.quadFunId) && api.minimapMarkers) continue;
        if (p === selected) continue;
        const [x, z] = toScreen(p.x, p.z);
        if (x < -10 || z < -10 || x > W + 10 || z > H + 10) continue;
        g.beginPath(); g.arc(x, z, 3.2, 0, 7); g.fillStyle = kindColor(p.kind); g.fill(); g.lineWidth = 1.2; g.strokeStyle = '#fff'; g.stroke();
        if (!showLabels) continue;
        const tw = g.measureText(p.name).width;
        const rect = [x + 6, z - 8, x + 6 + tw, z + 8];
        if (taken.some((t) => overlaps(rect, t))) continue;
        taken.push(rect);
        g.lineWidth = 3.4; g.strokeStyle = 'rgba(255,255,255,.92)'; g.strokeText(p.name, x + 6, z);
        g.fillStyle = '#1d2b3d'; g.fillText(p.name, x + 6, z);
      }
    }
    // professor errand markers (api.minimapMarkers, read live; nothing is drawn without the provider): a badge with
    // its glyph and a "Prof. Ada — Engineering" label, tappable like a place (Set target pins them)
    if (profDraw.length) {
      g.save(); // the badge sets textAlign/textBaseline/font: never leak them into the later draws
      for (const { m, x, z, r, label } of profDraw) {
        g.beginPath(); g.arc(x, z, r, 0, 7);
        g.fillStyle = m.color || '#ffc94d'; g.fill();
        g.lineWidth = 2; g.strokeStyle = 'rgba(20,16,8,.85)'; g.stroke();
        const glyph = m.glyph === 'p' ? '?' : (m.glyph === 'b' ? '' : (m.glyph || '!'));
        if (glyph) {
          g.fillStyle = '#1d1408';
          if (glyph === 'cam') {
            const sc = r * 0.58;
            g.fillRect(x - sc, z - sc * 0.55, sc * 2, sc * 1.3);
            g.fillStyle = m.color || '#5ca7ff';
            g.beginPath(); g.arc(x, z + sc * 0.1, sc * 0.36, 0, 7); g.fill();
          } else {
            const ch = glyph === 'claw' ? '★' : (glyph === 'food' ? '☕' : (glyph === 'music' ? '♪' : glyph));
            g.font = `800 ${Math.round(r * 1.15)}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
            g.textAlign = 'center'; g.textBaseline = 'middle';
            g.fillText(ch, x, z + 0.5);
          }
        }
        if (label) {
          g.font = labelFont;
          // the glyph above left textAlign 'center': reset so the label sits cleanly beside the badge
          g.textAlign = 'left'; g.textBaseline = 'middle';
          g.lineWidth = 3.4; g.strokeStyle = 'rgba(255,255,255,.92)'; g.strokeText(label.text, label.lx, z);
          g.fillStyle = '#1d2b3d'; g.fillText(label.text, label.lx, z);
        }
      }
      g.restore();
    }
    const activePin = guideApi()?.getPin?.() || null;
    if (selected && !matchesPin(activePin, selected)) {
      const [x, z] = toScreen(selected.x, selected.z);
      g.beginPath(); g.arc(x, z, 15, 0, 7); g.fillStyle = 'rgba(27,111,208,.2)'; g.fill();
      g.beginPath(); g.arc(x, z, 7, 0, 7); g.fillStyle = '#1b6fd0'; g.fill(); g.lineWidth = 2.5; g.strokeStyle = '#fff'; g.stroke();
      g.font = '700 13px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'; g.textBaseline = 'middle';
      g.lineWidth = 4; g.strokeStyle = 'rgba(255,255,255,.95)'; g.strokeText(selected.name, x + 12, z - 14);
      g.fillStyle = '#0b3a73'; g.fillText(selected.name, x + 12, z - 14);
    }
    // other players: small amber dots, names once zoomed in (greedy collision so they never pile up).
    // Ambient simulated students (q.academic?.sim / q.sim) never draw a name label — the map stays clean —
    // and their dots are slightly smaller/softer (quick win #9).
    const others = remotePlayers(api);
    if (others) {
      const names = s >= 0.7;
      const seen = [scaleRect]; // the scale bar's rect is reserved for player labels too
      if (names) { g.font = '600 11px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'; g.textBaseline = 'middle'; }
      for (const q of others.values()) {
        const [x, z] = toScreen(q.x, q.z);
        if (!(x > -10 && z > -10 && x < W + 10 && z < H + 10)) continue;
        const bot = q.academic?.sim === true || q.sim === true;
        const r = bot ? 4.2 : 5;
        g.lineWidth = 2; g.strokeStyle = '#fff'; g.fillStyle = bot ? 'rgba(255,178,87,.8)' : '#ff9f1c';
        g.beginPath(); g.arc(x, z, r, 0, 6.2832); g.fill(); g.stroke();
        if (names && q.name && !bot && seen.length < 41) {
          const label = String(q.name).slice(0, 24), tw = g.measureText(label).width;
          const r2 = [x + 8, z - 8, x + 10 + tw, z + 8];
          if (seen.some((t) => r2[0] < t[2] && r2[2] > t[0] && r2[1] < t[3] && r2[3] > t[1])) continue;
          seen.push(r2);
          g.lineWidth = 3; g.strokeStyle = 'rgba(255,255,255,.92)'; g.strokeText(label, x + 9, z); g.fillStyle = '#7a4a00'; g.fillText(label, x + 9, z);
        }
      }
    }
    // quest guide: suggested route, destination pin, place name & distance (or search area)
    const pl = api.getPlayer();
    const guide = api.questGuide?.get?.({ withRoute: true, player: pl }) || null;
    if (guide) drawFullMapQuest(g, guide, { toScreen, W, H, s, player: pl, small });
    const gMark = api.golemMarker?.get?.() || null;
    if (gMark) drawFullMapGolem(g, gMark, { toScreen, W, H, player: pl, small });
    const pulseOn = !!guide && guide.kind === 'point' && Number.isFinite(guide.x) && Number.isFinite(guide.z);
    if (pulseOn) {
      const [gx, gz] = toScreen(guide.x, guide.z);
      pulse.style.transform = `translate(${gx.toFixed(1)}px, ${gz.toFixed(1)}px)`;
      pulse.classList.toggle('is-pin', !!guide.isPin);
    }
    pulse.hidden = !pulseOn;
    // player
    if (pl) {
      const [x, z] = toScreen(pl.x, pl.z);
      g.save(); g.translate(x, z); g.rotate(Math.PI / 2 - pl.heading);
      g.shadowColor = 'rgba(0,0,0,.4)'; g.shadowBlur = 4;
      g.beginPath(); g.moveTo(0, -11); g.lineTo(8, 9); g.lineTo(0, 4); g.lineTo(-8, 9); g.closePath();
      g.fillStyle = '#1b6fd0'; g.fill(); g.shadowBlur = 0; g.lineWidth = 2.2; g.strokeStyle = '#fff'; g.stroke();
      g.restore();
      lastPX = pl.x; lastPZ = pl.z; lastPH = pl.heading;
    }
    // scale bar (bottom-left of stage): drawn on a subtle translucent white pill so it stays crisp; its rect
    // was reserved in `taken`/`seen` above, so no label can ever touch it
    g.fillStyle = 'rgba(255,255,255,0.88)';
    g.beginPath();
    if (typeof g.roundRect === 'function') g.roundRect(scaleRect[0], scaleRect[1], scaleRect[2] - scaleRect[0], scaleRect[3] - scaleRect[1], 8);
    else g.rect(scaleRect[0], scaleRect[1], scaleRect[2] - scaleRect[0], scaleRect[3] - scaleRect[1]);
    g.fill();
    g.lineWidth = 3; g.strokeStyle = 'rgba(255,255,255,.95)'; g.beginPath(); g.moveTo(bx, by - 5); g.lineTo(bx, by); g.lineTo(bx + bw, by); g.lineTo(bx + bw, by - 5); g.stroke();
    g.lineWidth = 1.4; g.strokeStyle = '#1d2b3d'; g.stroke();
    g.font = '600 11px system-ui, sans-serif'; g.textBaseline = 'alphabetic'; g.lineWidth = 3; g.strokeStyle = 'rgba(255,255,255,.95)';
    g.strokeText(lab, bx + bw + 8, by); g.fillStyle = '#1d2b3d'; g.fillText(lab, bx + bw + 8, by);
  }

  let rafId = 0;
  function loop() {
    rafId = 0;
    if (!running) return;
    if (anim) {
      const k = 0.22;
      view.cx += (anim.cx - view.cx) * k; view.cz += (anim.cz - view.cz) * k; view.s += (anim.s - view.s) * k;
      if (Math.abs(anim.cx - view.cx) < 0.05 && Math.abs(anim.cz - view.cz) < 0.05 && Math.abs(anim.s - view.s) < 0.002) { view.cx = anim.cx; view.cz = anim.cz; view.s = anim.s; anim = null; }
      dirty = true;
    }
    const pl = api.getPlayer();
    if (pl && (pl.x !== lastPX || pl.z !== lastPZ || pl.heading !== lastPH)) {
      if (!targetBar.hidden) syncTargetUi();
      dirty = true;
    }
    const sig = playersSig(remotePlayers(api)), nowT = performance.now();
    if (sig !== lastSig && nowT - lastOthersT > 80) { lastSig = sig; lastOthersT = nowT; dirty = true; }
    const gsig = (api.questGuide?.sig?.() || '') + '|' + (api.golemMarker?.sig?.() || '');
    if (gsig !== lastGuide) {
      lastGuide = gsig; syncTargetUi(); dirty = true;
      // the active quest target changed: re-pin the top of the (empty-query) place list
      if (search && !search.input.value.trim()) search.refresh();
    }
    const msig = api.minimapMarkers?.sig?.() || ''; // professor errand markers: repaint when any state changes
    if (msig !== lastMm) { lastMm = msig; dirty = true; }
    if (dirty) { dirty = false; draw(); }
    if (!rafId) rafId = requestAnimationFrame(loop);
  }

  // ---- pointer interaction: drag to pan, pinch to zoom, tap to select
  const ptrs = new Map();
  let tap = null, pinch = null;
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const r = canvas.getBoundingClientRect();
    tap = ptrs.size === 1 ? { x: e.clientX - r.left, y: e.clientY - r.top, t: performance.now(), moved: 0 } : null;
    if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) }; }
    anim = null;
    e.preventDefault();
  });
  canvas.addEventListener('pointermove', (e) => {
    const p = ptrs.get(e.pointerId); if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (ptrs.size === 1) {
      view.cx -= dx / view.s; view.cz -= dy / view.s; dirty = true;
      if (tap) tap.moved += Math.abs(dx) + Math.abs(dy);
    } else if (ptrs.size === 2 && pinch) {
      const [a, b] = [...ptrs.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch.d > 0 && d > 0) {
        const r = canvas.getBoundingClientRect();
        zoomAt((a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top, d / pinch.d);
      }
      pinch.d = d; tap = null;
    }
  });
  const end = (e) => {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.delete(e.pointerId);
    if (ptrs.size < 2) pinch = null;
    if (tap && e.type === 'pointerup' && tap.moved < 8 && performance.now() - tap.t < 600) tapAt(tap.x, tap.y);
    tap = null;
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = canvas.getBoundingClientRect();
    zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0016)));
  }, { passive: false });

  function tapAt(x, y) {
    syncPlaces();
    let best = null, bd = (api.isMobile ? 26 : 16) ** 2;
    for (const { p } of labelled) {
      const [sx, sy] = toScreen(p.x, p.z);
      const d = (sx - x) ** 2 + (sy - y) ** 2;
      if (d < bd) { bd = d; best = p; }
    }
    if (!best) { // a professor's errand badge: tappable like a place, so its pick panel offers Set target (pin)
      const mm = api.minimapMarkers?.list?.() || null;
      if (mm) {
        for (const m of mm) {
          if (!m || !Number.isFinite(m.x) || !Number.isFinite(m.z)) continue;
          const [sx, sy] = toScreen(m.x, m.z);
          const d = (sx - x) ** 2 + (sy - y) ** 2;
          if (d < bd) { bd = d; best = { name: m.label, kind: 'poi', x: m.x, z: m.z, profId: m.id, role: m.role }; }
        }
      }
    }
    if (!best && guideApi()) {
      const [wx, wz] = toWorld(x, y);
      if (wx >= bounds.minX && wx <= bounds.maxX && wz >= bounds.minZ && wz <= bounds.maxZ) {
        const b = buildingAt(wx, wz);
        if (b) {
          best = placeByRef.get(b.id) || {
            name: b.name || 'Campus building',
            kind: 'building',
            x: (b.bb[0] + b.bb[2]) / 2,
            z: (b.bb[1] + b.bb[3]) / 2,
            ref: b.id,
          };
        } else {
          best = { name: 'Marked spot', kind: 'spot', x: wx, z: wz, isSpot: true };
        }
      }
    }
    selectPlace(best, false);
  }

  return {
    el: root,
    get isOpen() { return !root.hidden; },
    open({ focusSearch = false, focus = null } = {}) {
      root.hidden = false;
      resize();
      const p = api.getPlayer();
      if (focus && Number.isFinite(focus.x) && Number.isFinite(focus.z)) {
        view.cx = focus.x; view.cz = focus.z;
        if (Number.isFinite(focus.radius) && focus.radius > 0) {
          view.s = clamp(Math.min(W, H) * 0.28 / focus.radius, minScale(), 1.6);
        } else {
          const d = p ? Math.hypot(focus.x - p.x, focus.z - p.z) : 0;
          const fit = d > 10 ? Math.min(W, H) * 0.42 / d : defaultScale();
          const cap = Math.max(defaultScale(), 1.15);
          view.s = clamp(Math.min(cap, Math.max(0.45, fit)), minScale(), 8);
        }
      } else {
        if (p) { view.cx = p.x; view.cz = p.z; }
        view.s = defaultScale();
      }
      if (guideApi()) {
        hint.textContent = api.isMobile
          ? 'Tap any place or spot to set a target, or search. Pinch to zoom.'
          : 'Click any place or spot to set a target, or search. Scroll to zoom, drag to pan. Esc closes.';
      }
      anim = null; selected = null; pick.hidden = true; ensureSearch(); search.clear(); search.refresh(); syncTargetUi();
      running = true; dirty = true; if (!rafId) rafId = requestAnimationFrame(loop);
      if (focusSearch) setTimeout(() => search.focus(), 30);
    },
    close() {
      root.hidden = true; running = false; search.blur();
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      ptrs.clear(); tap = pinch = null;
    },
    focusSearch() { search.focus(); },
  };
}
