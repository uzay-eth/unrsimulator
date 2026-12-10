// Campus Guide: what an answer depends on, and setting the pointer. Pure: no three.js, no DOM.
import { hasNpcAction } from '../npcdialog/actions.js';
import { escMenuItems } from '../mmo/menu-esc.js';
import { isVisitor } from '../ui/social/student.js';

/**
 * Is there a Menu "Classes" entry? The FIRST_CLASS switch builds it; Sage only detects it, by any of three signals:
 *   1. `api.academics.firstClass` is set: src/mmo/index.js adds the Menu's Classes tile (src/firstclass/menu.js, id
 *      'classes') from exactly this, the server's year_cfg.firstClass. This is the signal of today's build.
 *   2. a registered conversation-box action `openClasses` (src/npcdialog/actions.js), or
 *   3. an item with id 'classes' in the plain Esc menu model (src/mmo/menu-esc.js escMenuItems).
 * With none of them (FIRST_CLASS off) Sage uses the wording without "Menu > Classes".
 */
export function classesEntryPresent({ api = null, hasAction = hasNpcAction, menuItems = escMenuItems } = {}) {
  try { if (api?.academics?.firstClass) return true; } catch { /* no academics */ }
  try { if (hasAction('openClasses')) return true; } catch { /* no action registry */ }
  try { const items = menuItems(); if (Array.isArray(items) && items.some((it) => it && it.id === 'classes')) return true; } catch { /* no menu */ }
  return false;
}

/** The ctx of shared/campus-guide.js cgAnswer for this page, read fresh at each answer. */
export function answerCtx({ api, resolve, visitor = isVisitor, classes = classesEntryPresent } = {}) {
  let v = false;
  try { v = !!visitor(api?.net); } catch { v = false; }
  return { mobile: !!api?.isMobile, visitor: v, classes: !!classes({ api }), resolve };
}

export const HERE_M = 16; // the guide clears a pin as reached within 14 m (src/mmo/guide/pin.js PIN_ARRIVE_M)

/**
 * Point the game at an answer's place: the guide's single map target (api.guide.setPin: the tracker's "Map target"
 * card, the minimap arrow, the full-map pin, the beam), for visitors too and with no quest. A build without the
 * guide (VITE_GUIDE off: no api.guide, or setPin returns null) opens the full map on the spot instead, as
 * src/year/academics/declare-ui.js guideToPlace does. Never teleports.
 * A place within HERE_M of the player gets no pin (it would be cleared as reached at once): a toast says
 * "<label> is right here." instead.
 * -> 'here' | 'pin' | 'map' | false
 */
export function setGuidePointer(api, ui, pointer, { player = null } = {}) {
  if (!pointer || !Number.isFinite(pointer.x) || !Number.isFinite(pointer.z)) return false;
  const { x, z } = pointer;
  const label = pointer.label || pointer.name || 'Marked spot';
  if (player && Number.isFinite(player.x) && Number.isFinite(player.z) && Math.hypot(player.x - x, player.z - z) <= HERE_M) {
    // force: the answer to the player's own press; the onboarding tutorial drops every other toast (src/ui/dialogue.js)
    try { ui?.showToast?.(`${label} is right here.`, { force: true }); } catch (e) { console.error('[campusguide] toast', e); }
    return 'here';
  }
  const pin = { name: label, label, x, z };
  if (typeof pointer.ref === 'string' && pointer.ref) pin.ref = pointer.ref;
  const g = api?.guide || api?.questGuide;
  if (g && typeof g.setPin === 'function') {
    let r = null;
    try { r = g.setPin(pin); } catch (e) { console.error('[campusguide] pin', e); r = null; }
    if (r) return 'pin';
  }
  if (typeof ui?.openMap === 'function') {
    try { ui.openMap({ focus: { x, z, radius: 60 } }); return 'map'; } catch (e) { console.error('[campusguide] map', e); }
  }
  return false;
}
