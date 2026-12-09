// installWardrobe: the wear slots at the top of the Bag and the season's stall
// (docs/designs/wardrobe-christmas.md sections 6, 7 and 14). It reads the economy client's state and sends through it;
// nothing here talks to the server on its own. No CSS and no three.js import in this file, so node --test can load
// it: src/wardrobe/index.js passes the drawing functions in.
import { itemById } from '../../shared/econ.js';
import { SEASON_SHOP, accOf } from '../../shared/econ-season.js';
import { addErrorText } from '../econ/errors.js';
import { itemInfo, wornBySlot } from '../econ/model.js';
import { money } from '../econ/money.js';
import { guideToPlace } from '../year/academics/declare-ui.js';
import { createWearPanel } from './panel.js';
import { createSeasonShop } from './shop.js';

/** The slots whose worn piece recolours the body (the look's own colour fields). */
const COLOUR_SLOTS = ['top', 'bottom', 'shoes'];
export const STALL_PIN = 'wd-stall';
export const OFFLINE_TEXT = 'Not connected to the campus server right now.';

/** Text for the stall's own refusal codes (the other codes of a refused buy are the economy's own sentences). */
export const WARDROBE_ERROR_TEXT = Object.freeze({
  season_off: 'The Christmas stall is not open right now.',
  season_closed: 'The Christmas stall is closed. Pieces you own are yours to keep.',
  not_for_sale: 'The Christmas stall does not sell that.',
});

/**
 * What the local player wears, from its own Bag state: { top, bottom, shoes, acc } (a colour only for a slot with a
 * worn piece), or null without a state. `accessories` false leaves the list empty (a server without the wardrobe
 * shows no accessory to anyone, so the wearer sees none either).
 */
export function wornLook(state, { accessories = true } = {}) {
  if (!state || !Array.isArray(state.items)) return null;
  const worn = wornBySlot(state);
  const out = { acc: accessories ? accOf(Object.values(worn).map((it) => it.kind)) : [] };
  for (const slot of COLOUR_SLOTS) {
    const color = worn[slot] ? itemById(worn[slot].kind)?.color : null;
    if (Number.isInteger(color)) out[slot] = color;
  }
  return out;
}
const lookSig = (w) => (w ? `${w.top ?? ''}|${w.bottom ?? ''}|${w.shoes ?? ''}|${w.acc.join(',')}` : '');

/** The sale as the client may show it: { on, open, endsAt, now }, `now` on the server's clock (client.js wardrobeCfg). */
export function saleOf(client, nowMs = Date.now()) {
  const w = client?.cfg?.wardrobe;
  if (!client?.active || !w) return { on: false, open: false, endsAt: SEASON_SHOP.endsAt, now: NaN };
  const now = nowMs + (Number(w.skewMs) || 0);
  return { on: true, open: w.sale === true && now < w.endsAt, endsAt: w.endsAt, now };
}

/** "Bought Santa Hat for 500 Wolf Bucks. It is in your Bag." (the name and the price are the server's answer). */
export function boughtText(res) {
  const kind = typeof res?.kind === 'string' ? res.kind : res?.action?.kind;
  const price = Number.isInteger(res?.price) && res.price > 0 ? res.price : null;
  return `Bought ${itemInfo(kind).name}${price ? ' for ' + money(price) : ''}. It is in your Bag.`;
}

/**
 * @param engine the game engine (its local avatar: engine.avatar.setWear, real look only)
 * @param api    the game API (api.econ must be installed)
 * @param deps   { doc, win, timers, now, setAccessoryDresser, mountAccessories, setAccessoryLod, renderAvatarStill }
 */
export function installWardrobe(engine, api, ui, {
  doc = document, win = window, timers = null, now = () => Date.now(),
  setAccessoryDresser = null, mountAccessories = null, setAccessoryLod = null, renderAvatarStill = null,
} = {}) {
  const econ = api?.econ;
  const parts = econ?._;
  if (!econ || !parts?.client || !parts?.inv || !parts?.layers || typeof parts.inv.setWearPart !== 'function') return null;
  const { client, inv, layers } = parts;
  const toast = typeof parts.toast === 'function' ? parts.toast : (t) => { if (t) ui?.showToast?.(t); };
  const sale = () => saleOf(client, now());
  let disposed = false;

  // ---- how accessories are drawn (the real look's avatars ask this; other looks draw none)
  if (typeof setAccessoryDresser === 'function' && typeof mountAccessories === 'function') {
    setAccessoryDresser({
      dress: (person, accIds) => mountAccessories(person, accIds),
      undress: (person) => mountAccessories(person, []),
      lod: (person, level) => setAccessoryLod?.(person, level),
    });
  }

  // ---- the local player's own avatar: the server's look for this player is sent to everyone else, never back
  let wearSig = null, wearAvatar = null;
  function applyWear(force = false) {
    if (disposed) return;
    const avatar = engine?.avatar;
    if (!avatar || typeof avatar.setWear !== 'function') return;
    const w = client.active ? wornLook(client.state, { accessories: !!client.cfg?.wardrobe }) : null;
    const sig = lookSig(w);
    if (force !== true && avatar === wearAvatar && sig === wearSig) return;
    wearAvatar = avatar; wearSig = sig;
    try { avatar.setWear(w); } catch (e) { console.error('[wardrobe] wear', e); }
  }

  // ---- the stall
  const world = () => engine?.world || api?.world;
  const readSpot = (s) => (s && Number.isFinite(s.x) && Number.isFinite(s.z) && Number.isFinite(s.r) && s.r > 0
    ? { x: s.x, z: s.z, r: s.r, label: typeof s.label === 'string' && s.label.trim() ? s.label.trim() : 'the Quad Outfits stall' }
    : null);
  let stallSpot = readSpot(api?.wardrobeStallSpot);
  const stallLabel = () => stallSpot?.label || SEASON_SHOP.places[0]?.label || 'the Joe bookstore counter';
  const atStall = () => {
    if (client.state?.atJoe === true) return true;
    if (!stallSpot) return false;
    const p = (typeof api?.getPlayer === 'function' ? api.getPlayer() : engine?.player) || null;
    return !!p && Number.isFinite(p.x) && Number.isFinite(p.z) && Math.hypot(p.x - stallSpot.x, p.z - stallSpot.z) <= stallSpot.r;
  };
  function guideToStall() {
    if (stallSpot) {
      const pin = {
        id: `quest:${STALL_PIN}`,
        kind: 'point',
        name: SEASON_SHOP.name,
        label: SEASON_SHOP.name,
        action: `${SEASON_SHOP.name} (${stallSpot.label})`,
        x: stallSpot.x,
        z: stallSpot.z,
        fromYearQuest: true,
      };
      if (typeof api?.guide?.setPin === 'function') { api.guide.setPin(pin); return 'pin'; }
      if (typeof api?.questGuide?.setPin === 'function') { api.questGuide.setPin(pin); return 'pin'; }
      if (typeof api?.questGuide?.openOnMap === 'function') { api.questGuide.openOnMap(pin); return 'map'; }
      if (typeof ui?.openMap === 'function') { ui.openMap({ focus: { x: stallSpot.x, z: stallSpot.z } }); return 'map'; }
    }
    const p = SEASON_SHOP.places[0];
    const title = `${SEASON_SHOP.name}: at ${p.label}`;
    const res = guideToPlace(api, ui, world(), { id: STALL_PIN, place: p.pin, title })
      || guideToPlace(api, ui, world(), { id: STALL_PIN, place: p.place, title });
    if (!res) toast(`${p.place} is not on the map yet.`);
    return res;
  }
  const shop = createSeasonShop({
    client, layers, toast, sale,
    atStall,
    stallLabel,
    guideToStall,
    autoFocus: () => !api?.isMobile,
    doc, win, ...(timers || {}),
  });
  function openSeasonShop() {
    if (disposed || !client.active || !sale().on || layers.blocked) return false;
    ui?.closeMap?.();
    shop.open();
    return true;
  }

  // ---- the wear slots in the Bag
  const panel = createWearPanel({
    client, toast,
    onSelect: (slot) => { if (slot) inv.clearSelection(); else inv.renderAct(); },
    openShop: () => { openSeasonShop(); },
    showShop: () => sale().open,
    renderPicture: typeof renderAvatarStill === 'function' ? (canvas) => renderAvatarStill(engine, canvas) : null,
    showRing: inv.showRing, hideRing: inv.hideRing,
    doc, win, ...(timers || {}),
  });
  const selectedWorn = () => (panel.selected && client.state ? wornBySlot(client.state)[panel.selected] || null : null);
  let shown = false; // the Bag is open and the panel has been painted since it opened
  inv.setWearPart({
    el: panel.el,
    // The avatar first: the picture is taken of what is worn now. The first paint after the Bag opens takes the
    // picture again (the look may have changed in the creator); later paints only when the worn set changes.
    render: () => {
      applyWear();
      const first = !shown;
      shown = true;
      panel.render(first ? { picture: true } : null);
    },
    selectedWorn,
    takeOff: () => {
      const slot = panel.selected;
      if (!slot || !selectedWorn()) return null;
      if (!client.canAct) { toast(OFFLINE_TEXT); return null; }
      return client.unwear(slot);
    },
    // called when a Bag slot is selected, and when the Bag closes
    clear: () => { if (!inv.isOpen) shown = false; if (panel.selected) panel.select(null); },
  });
  econ.wearMovedToBag?.();

  const offText = addErrorText((code) => (Object.hasOwn(WARDROBE_ERROR_TEXT, code) ? WARDROBE_ERROR_TEXT[code] : null));
  const clearPin = () => {
    try { if (String(api?.guide?.getPin?.()?.id || '') === 'quest:' + STALL_PIN) api.guide.clearPin?.(); } catch {}
  };
  // (the stall window and the panel listen to the client themselves: state, cfg, pending, holder)
  const offs = [
    offText,
    client.on('state', () => applyWear()),
    // the sale opened, closed or ended: the panel's stall button follows (the Bag repaints its wear part)
    client.on('cfg', () => { applyWear(); inv.render(); }),
    // another holder: nothing of the last one stays (its worn selection, its way to the stall, its pieces on the avatar)
    client.on('holder', () => { clearPin(); applyWear(); }),
    client.on('result', (res) => { if (res?.ok && res.action?.t === 'econ_wd_buy') toast(boughtText(res)); }),
  ];
  applyWear();

  const publicApi = {
    version: 1,
    /** The season's stall window. A stall in the world calls this; so does the wear panel's button. */
    openSeasonShop,
    closeSeasonShop: () => shop.close(),
    /** Optional hosted stall spot (Quad Outfits stall: { x, z, r, label }); null restores the default fallback. */
    setStallSpot(spot) {
      stallSpot = readSpot(spot);
      if (shop.isOpen) shop.render();
    },
    get shopOpen() { return !!shop.isOpen; },
    get sale() { return sale(); },
    _: { panel, shop, applyWear, wornLook: () => wornLook(client.state, { accessories: !!client.cfg?.wardrobe }) },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const off of offs) { try { off?.(); } catch {} }
      clearPin();
      try { inv.setWearPart(null); } catch {}
      try { shop.dispose?.(); } catch {}
      try { panel.dispose?.(); } catch {}
      try { engine?.avatar?.setWear?.(null); } catch {}
      if (typeof setAccessoryDresser === 'function') setAccessoryDresser(null);
      if (api.wardrobe === publicApi) api.wardrobe = null;
    },
  };
  api.wardrobe = publicApi;
  return publicApi;
}
