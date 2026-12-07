// Wave 3 GUIDE lane (PR 2, VITE_GUIDE=1): custom map pin target normalization, arrival check,
// and single-target HUD card (replaces the quest tracker slot cleanly so strictly ONE target card shows on screen).
import { h } from '../../ui/util.js';
import { pointInRing } from './path.js';
import { shortPlaceName } from './nevadafit.js';

const PIN_ARRIVE_M = 14;
const PIN_BUILDING_MARGIN_M = 12;
const PIN_MAX_ALT_M = 12;

function distToSegment(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const l2 = dx * dx + dz * dz;
  if (l2 < 1e-8) return Math.hypot(px - ax, pz - az);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

function distToRing(x, z, ring) {
  if (!Array.isArray(ring) || ring.length < 3) return Infinity;
  if (pointInRing(x, z, ring)) return 0;
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const d = distToSegment(x, z, a[0], a[1], b[0], b[1]);
    if (d < best) best = d;
  }
  return best;
}

/** Find a building footprint containing (x, z) in world.buildings or model.buildings. */
export function findBuildingAt(worldOrModel, x, z) {
  const list = worldOrModel?.buildings;
  if (!Array.isArray(list) || !Number.isFinite(x) || !Number.isFinite(z)) return null;
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    if (!Array.isArray(b?.fp) || b.fp.length < 3) continue;
    if (b.bb && (x < b.bb[0] || x > b.bb[2] || z < b.bb[1] || z > b.bb[3])) continue;
    if (!pointInRing(x, z, b.fp)) continue;
    if (Array.isArray(b.holes) && b.holes.some((hole) => hole.length >= 3 && pointInRing(x, z, hole))) continue;
    return b;
  }
  return null;
}

/**
 * Normalize a custom map pin or YEAR department target into the single-target guide shape.
 * Supports `{ name, x, z, ref?, label?, action?, kind?, top? }` (matches docs/wave3/SEAMS.md).
 */
export function normalizePinTarget(input, world = null) {
  if (!input || !Number.isFinite(input.x) || !Number.isFinite(input.z)) return null;
  const x = +input.x;
  const z = +input.z;
  let ref = typeof input.ref === 'string' && input.ref ? input.ref : null;
  let building = null;
  if (ref && Array.isArray(world?.buildings)) {
    building = world.buildings.find((b) => b.id === ref) || null;
  }
  if (!building && Array.isArray(world?.buildings)) {
    building = findBuildingAt(world, x, z);
    if (building?.id) ref = building.id;
  }
  const rawName = typeof input.label === 'string' && input.label.trim()
    ? input.label.trim()
    : (typeof input.name === 'string' && input.name.trim() ? input.name.trim() : (building?.name || 'Marked spot'));
  const label = shortPlaceName(rawName).slice(0, 64);
  const action = typeof input.action === 'string' && input.action.trim()
    ? input.action.trim().slice(0, 96)
    : (label === 'Marked spot' ? 'Go to marked spot' : `Go to ${label}`);
  const top = Number.isFinite(input.top)
    ? input.top
    : (Number.isFinite(building?.top) ? building.top : null);
  return {
    kind: 'point',
    id: `pin:${ref || `${x.toFixed(1)},${z.toFixed(1)}`}`,
    source: 'pin',
    isPin: true,
    title: label,
    label,
    action,
    x,
    z,
    top,
    ref,
    fromYear: false,
  };
}

/** True iff the player has reached a custom map target on foot or low broom (never high overflight). */
export function pinReached(pin, player, { building = null, groundY = 0 } = {}) {
  if (!pin || !player || !Number.isFinite(player.x) || !Number.isFinite(player.z)) return false;
  if (player.mode === 'broom' && Number.isFinite(player.y)) {
    const gy = Number.isFinite(groundY) ? groundY : 0;
    if (player.y - gy > PIN_MAX_ALT_M) return false;
  }
  if (Math.hypot(player.x - pin.x, player.z - pin.z) <= PIN_ARRIVE_M) return true;
  if (building && Array.isArray(building.fp) && building.fp.length >= 3) {
    return distToRing(player.x, player.z, building.fp) <= PIN_BUILDING_MARGIN_M;
  }
  return false;
}

/** Check whether a map selection object matches the currently active custom pin. */
export function pinMatchesSelection(pin, sel) {
  if (!pin || !sel || !Number.isFinite(sel.x) || !Number.isFinite(sel.z)) return false;
  if (pin.ref && sel.ref && pin.ref === sel.ref) return true;
  return Math.hypot(pin.x - sel.x, pin.z - sel.z) < 4;
}

/**
 * Compact non-blocking HUD card for an active custom map target (VITE_GUIDE=1).
 * Occupies the exact tracker slot so strictly ONE target card appears on screen on desktop & phone.
 */
export function createPinHudCard(layer, { onOpenMap, onClear } = {}) {
  if (!layer || typeof document === 'undefined') {
    return { update() {}, hide() {}, dispose() {}, get visible() { return false; } };
  }
  const wrap = h('div', 'mmo-pin-card');
  wrap.hidden = true;
  wrap.setAttribute('role', 'region');
  wrap.setAttribute('aria-label', 'Marked map target');

  const mainBtn = h('button', 'mmo-pin-card-main');
  mainBtn.type = 'button';
  mainBtn.title = 'Show target on map';

  const topRow = h('span', 'mmo-pin-card-top');
  const kicker = h('span', 'mmo-pin-card-kicker', 'Map target');
  const distEl = h('b', 'mmo-pin-card-dist');
  topRow.append(kicker, distEl);
  const titleEl = h('strong', 'mmo-pin-card-title');
  const actEl = h('span', 'mmo-pin-card-act');
  mainBtn.append(topRow, titleEl, actEl);

  const clearBtn = h('button', 'mmo-pin-card-x', '×');
  clearBtn.type = 'button';
  clearBtn.setAttribute('aria-label', 'Clear marked target');
  clearBtn.title = 'Clear marked target';

  wrap.append(mainBtn, clearBtn);
  layer.append(wrap);

  let shown = false;
  let lastTitle = '', lastAct = '', lastDist = '';

  mainBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    onOpenMap?.();
  });
  clearBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    onClear?.();
  });

  function hide() {
    shown = false;
    wrap.hidden = true;
  }

  function update(pin, player) {
    if (!pin) {
      if (shown) hide();
      return;
    }
    const tText = pin.label || pin.title || 'Marked spot';
    const aText = pin.action || `Go to ${tText}`;
    const dText = player && Number.isFinite(player.x) && Number.isFinite(player.z)
      ? `${Math.max(0, Math.round(Math.hypot(pin.x - player.x, pin.z - player.z)))}\u00A0m`
      : '';
    if (tText !== lastTitle) { lastTitle = tText; titleEl.textContent = tText; }
    if (aText !== lastAct) { lastAct = aText; actEl.textContent = aText; }
    if (dText !== lastDist) { lastDist = dText; distEl.textContent = dText; }
    distEl.hidden = !dText;
    if (!shown) { shown = true; wrap.hidden = false; }
  }

  return {
    update,
    hide,
    get visible() { return shown; },
    dispose() { hide(); wrap.remove(); },
  };
}
